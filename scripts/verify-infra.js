import pg from 'pg';
import { loadRootEnv } from '../packages/shared/src/env.js';

loadRootEnv();

const { Client } = pg;

async function queryOne(connectionString, sql) {
  const client = new Client({ connectionString, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

async function waitForPostgres(url, retries = 10) {
  for (let i = 1; i <= retries; i += 1) {
    try {
      await queryOne(url, 'SELECT 1');
      return;
    } catch (err) {
      if (i === retries) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

async function main() {
  const checks = [
    { name: 'user_db', url: process.env.USER_DB_URL, table: 'users' },
    { name: 'venue_db', url: process.env.VENUE_DB_URL, table: 'fields' },
    { name: 'booking_db', url: process.env.BOOKING_DB_URL, table: 'bookings' },
    { name: 'payment_db', url: process.env.PAYMENT_DB_URL, table: 'payments' },
  ];

  await waitForPostgres(checks[0].url);

  for (const c of checks) {
    const res = await queryOne(c.url, `SELECT COUNT(*)::int AS cnt FROM ${c.table}`);
    console.log(`[PASS] ${c.name}: connected as dedicated user, table '${c.table}' readable (rows=${res.rows[0].cnt})`);
  }

  // Verify btree_gist exclusion constraint exists on booking_db
  const constraintRes = await queryOne(
    process.env.BOOKING_DB_URL,
    "SELECT conname, contype FROM pg_constraint WHERE conname = 'no_overlap' AND contype = 'x'"
  );
  if (constraintRes.rowCount !== 1) {
    throw new Error('Expected btree_gist exclusion constraint no_overlap in booking_db!');
  }
  console.log('[PASS] booking_db: exclusion constraint no_overlap (btree_gist) verified');

  // Verify strict cross-database isolation: user_svc MUST be rejected by booking_db
  const crossDbUrl = process.env.USER_DB_URL.replace(/\/user_db$/, '/booking_db');
  let blocked = false;
  try {
    await queryOne(crossDbUrl, 'SELECT 1');
  } catch (err) {
    blocked = err.code === '42501' || /permission denied/i.test(err.message);
  }
  if (!blocked) {
    throw new Error('SECURITY FAILURE: user_svc was able to connect to booking_db!');
  }
  console.log('[PASS] isolation: user_svc denied access to booking_db (42501 permission denied)');

  // Verify Mailpit HTTP UI/API
  const mailpitPort = process.env.MAILPIT_UI_PORT || 8025;
  const mailpitRes = await fetch(`http://127.0.0.1:${mailpitPort}/api/v1/info`, {
    signal: AbortSignal.timeout(3000),
  });
  if (!mailpitRes.ok) {
    throw new Error(`Mailpit health check failed with HTTP ${mailpitRes.status}`);
  }
  console.log(`[PASS] mailpit: Web UI & API ready on http://127.0.0.1:${mailpitPort}`);
}

main().catch((err) => {
  console.error('[FAIL]', err.message);
  process.exit(1);
});

