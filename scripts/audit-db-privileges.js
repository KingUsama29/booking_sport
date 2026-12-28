import pg from 'pg';
import { loadRootEnv } from '../packages/shared/src/env.js';

loadRootEnv();

async function main() {
  // 1. Revoke DELETE from venue_svc on live venue_db to match updated 03-venue-schema.sql
  const venueAdmin = new pg.Client({
    connectionString: `${process.env.POSTGRES_ADMIN_BASE_URL}/venue_db`,
  });
  await venueAdmin.connect();
  await venueAdmin.query('REVOKE DELETE ON TABLE venues, fields, tariffs FROM venue_svc');
  await venueAdmin.end();
  console.log('[PASS] venue_db: revoked DELETE privilege from venue_svc');

  // 2. Audit ALL 4 runtime DB users: verify ZERO DELETE/TRUNCATE/CREATE privileges & ZERO cross-DB access
  const matrix = [
    { db: 'user_db', role: 'user_svc', url: process.env.USER_DB_URL, table: 'users' },
    { db: 'venue_db', role: 'venue_svc', url: process.env.VENUE_DB_URL, table: 'fields' },
    { db: 'booking_db', role: 'booking_svc', url: process.env.BOOKING_DB_URL, table: 'bookings' },
    { db: 'payment_db', role: 'payment_svc', url: process.env.PAYMENT_DB_URL, table: 'payments' },
  ];

  for (const item of matrix) {
    const client = new pg.Client({ connectionString: item.url });
    await client.connect();

    const privRes = await client.query(
      `SELECT
         has_table_privilege($1, $2, 'SELECT') AS can_select,
         has_table_privilege($1, $2, 'INSERT') AS can_insert,
         has_table_privilege($1, $2, 'UPDATE') AS can_update,
         has_table_privilege($1, $2, 'DELETE') AS can_delete,
         has_table_privilege($1, $2, 'TRUNCATE') AS can_truncate,
         has_schema_privilege($1, 'public', 'CREATE') AS can_create_ddl`,
      [item.role, `public.${item.table}`]
    );
    const p = privRes.rows[0];
    if (!p.can_select || !p.can_insert || !p.can_update || p.can_delete || p.can_truncate || p.can_create_ddl) {
      throw new Error(`Privilege audit failed for ${item.role} on ${item.db}.${item.table}: ${JSON.stringify(p)}`);
    }
    await client.end();
    console.log(
      `[PASS] ${item.role}@${item.db}: SELECT/INSERT/UPDATE=true, DELETE/TRUNCATE/DDL=false`
    );

    // Confirm cross-DB denial against every other DB
    for (const other of matrix) {
      if (other.db === item.db) continue;
      const badUrl = item.url.replace(`/${item.db}`, `/${other.db}`);
      const c2 = new pg.Client({ connectionString: badUrl });
      let denied = false;
      try {
        await c2.connect();
      } catch (err) {
        denied = err.code === '42501' || /permission denied/i.test(err.message);
      } finally {
        await c2.end().catch(() => {});
      }
      if (!denied) {
        throw new Error(`CROSS-DB LEAK: ${item.role} connected to ${other.db}!`);
      }
    }
  }
  console.log('[PASS] Full 4x4 cross-database isolation matrix (12/12 cross-DB attempts denied)');
}

main().catch((err) => {
  console.error('[PRIV AUDIT FAIL]', err.message);
  process.exit(1);
});

