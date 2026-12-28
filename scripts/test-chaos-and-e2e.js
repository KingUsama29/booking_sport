import { spawn } from 'node:child_process';
import express from 'express';
import pg from 'pg';
import { createServiceClient, loadRootEnv } from '../packages/shared/src/index.js';
import { computeMidtransSignature } from '../services/payment-service/src/services/paymentService.js';

loadRootEnv();

const SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;
const MAILPIT_PORT = process.env.MAILPIT_UI_PORT || 8025;
const MOCK_SERVER_KEY = 'SB-Mid-server-CHAOS-E2E-KEY-99999';
const GATEWAY_BASE = `http://127.0.0.1:${process.env.API_GATEWAY_PORT || 3000}`;

const SERVICE_DEFS = {
  gateway: { name: 'api-gateway', entry: 'services/api-gateway/src/server.js', port: Number(process.env.API_GATEWAY_PORT || 3000) },
  auth: { name: 'auth-service', entry: 'services/auth-service/src/server.js', port: Number(process.env.AUTH_SERVICE_PORT || 3001) },
  pricing: { name: 'pricing-service', entry: 'services/pricing-service/src/server.js', port: Number(process.env.PRICING_SERVICE_PORT || 3002) },
  notification: { name: 'notification-service', entry: 'services/notification-service/src/server.js', port: Number(process.env.NOTIFICATION_SERVICE_PORT || 3003) },
  user: { name: 'user-service', entry: 'services/user-service/src/server.js', port: Number(process.env.USER_SERVICE_PORT || 3004) },
  venue: { name: 'venue-service', entry: 'services/venue-service/src/server.js', port: Number(process.env.VENUE_SERVICE_PORT || 3005) },
  booking: { name: 'booking-service', entry: 'services/booking-service/src/server.js', port: Number(process.env.BOOKING_SERVICE_PORT || 3006) },
  payment: { name: 'payment-service', entry: 'services/payment-service/src/server.js', port: Number(process.env.PAYMENT_SERVICE_PORT || 3007) },
  katalog: { name: 'katalog-aggregator', entry: 'services/katalog-aggregator/src/server.js', port: Number(process.env.KATALOG_AGGREGATOR_PORT || 3008) },
  laporan: { name: 'laporan-aggregator', entry: 'services/laporan-aggregator/src/server.js', port: Number(process.env.LAPORAN_AGGREGATOR_PORT || 3009) },
};

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function waitForReady(port, name, retries = 40) {
  for (let i = 1; i <= retries; i += 1) {
    try {
      const h = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(800) });
      const r = await fetch(`http://127.0.0.1:${port}/readyz`, { signal: AbortSignal.timeout(800) });
      if (h.ok && r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${name} (:${port}) failed to become ready`);
}

async function waitForDown(port, retries = 25) {
  for (let i = 1; i <= retries; i += 1) {
    try {
      await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(300) });
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Port ${port} did not shut down in time`);
}

async function gwFetch(path, { method = 'GET', token = null, headers = {}, body = undefined } = {}) {
  const finalHeaders = { Accept: 'application/json', ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';
  const res = await fetch(`${GATEWAY_BASE}${path}`, {
    method,
    headers: finalHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, headers: res.headers };
}

async function main() {
  const procs = new Map();
  const runId = Date.now();
  const testDate = '2028-09-10';
  const createdUserIds = [];
  const createdOwnerIds = [];
  const createdOrderIds = [];
  const mailpitIdsToDelete = [];

  // Mock Midtrans Sandbox server with configurable status responses
  const midtransStatusMap = new Map();
  const mockMidtransApp = express();
  mockMidtransApp.use(express.json());
  mockMidtransApp.post('/snap/v1/transactions', (req, res) => {
    const oid = req.body.transaction_details.order_id;
    res.status(201).json({
      token: `snap-chaos-${oid}`,
      redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/snap-chaos-${oid}`,
    });
  });
  mockMidtransApp.get('/v2/:orderId/status', (req, res) => {
    const mode = midtransStatusMap.get(req.params.orderId) || '404';
    if (mode === '404') {
      return res.status(200).json({ status_code: '404', status_message: "Transaction doesn't exist." });
    }
    return res.status(200).json({ status_code: '200', transaction_status: mode, payment_type: 'qris' });
  });
  mockMidtransApp.post('/v2/:orderId/expire', (_req, res) => {
    res.status(200).json({ status_code: '407', transaction_status: 'expire' });
  });

  const mockMidtransServer = await new Promise((resolve) => {
    const s = mockMidtransApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const midtransPort = mockMidtransServer.address().port;

  function startService(key, extraEnv = {}) {
    const def = SERVICE_DEFS[key];
    const child = spawn(process.execPath, [def.entry], {
      env: {
        ...process.env,
        LOG_LEVEL: 'error',
        MIDTRANS_SERVER_KEY: MOCK_SERVER_KEY,
        MIDTRANS_SNAP_URL: `http://127.0.0.1:${midtransPort}/snap/v1/transactions`,
        MIDTRANS_API_BASE_URL: `http://127.0.0.1:${midtransPort}`,
        BOOKING_CRON_GRACE_SECONDS: '0',
        BOOKING_CRON_SCHEDULE: '*/2 * * * * *', // every 2 seconds for live cron test!
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    procs.set(key, child);
    return waitForReady(def.port, def.name);
  }

  async function stopService(key) {
    const child = procs.get(key);
    if (child && !child.killed) {
      child.kill('SIGTERM');
    }
    procs.delete(key);
    await waitForDown(SERVICE_DEFS[key].port);
  }

  try {
    // 1. Boot all 10 live processes
    await Promise.all(Object.keys(SERVICE_DEFS).map((k) => startService(k)));
    console.log('[PASS 1/7] All 10 live processes booted cleanly');

    // 2. Verify ALL 9 internal service ports reject unauthenticated direct calls (401)
    //    AND Gateway hides internal endpoints (404)
    const directChecks = [
      ['auth', 'POST', '/auth/login'],
      ['pricing', 'POST', '/pricing/calculate'],
      ['notification', 'POST', '/notifications/email'],
      ['user', 'GET', '/users/me'],
      ['venue', 'GET', '/fields'],
      ['booking', 'GET', '/reservasi'],
      ['payment', 'POST', '/payments/webhook'],
      ['katalog', 'GET', '/katalog?tanggal=2028-09-10'],
      ['laporan', 'GET', '/laporan?dari=2028-01-01&sampai=2028-12-31'],
    ];
    for (const [key, method, path] of directChecks) {
      const r = await fetch(`http://127.0.0.1:${SERVICE_DEFS[key].port}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'POST' ? '{}' : undefined,
      });
      assert(r.status === 401, `Direct call to ${key}${path} without X-Service-Token expected 401, got ${r.status}`);
    }
    for (const hiddenPath of ['/pricing/calculate', '/notifications/email', '/internal/users/verify-credentials']) {
      const r = await gwFetch(hiddenPath, { method: 'POST', body: {} });
      assert(r.status === 404, `Gateway must hide ${hiddenPath} (404), got ${r.status}`);
    }
    console.log('[PASS 2/7] Direct port lockdown (9/9 -> 401) & Gateway internal hiding (3/3 -> 404)');

    // 3. Register & login Owner A, Owner B, Customer A, Customer B
    const createAccount = async (label, role) => {
      const email = `chaos_${label}_${runId}@example.com`;
      const reg = await gwFetch('/users', {
        method: 'POST',
        body: { nama: `User ${label}`, email, password: 'Password123!', role },
      });
      assert(reg.status === 201, `Register ${label} failed (${reg.status})`);
      createdUserIds.push(reg.json.data.id);
      if (role === 'owner') createdOwnerIds.push(reg.json.data.id);

      const log = await gwFetch('/auth/login', { method: 'POST', body: { email, password: 'Password123!' } });
      assert(log.status === 200, `Login ${label} failed (${log.status})`);
      return { id: reg.json.data.id, token: log.json.data.access_token };
    };

    const ownerA = await createAccount('ownerA', 'owner');
    const ownerB = await createAccount('ownerB', 'owner');
    const custA = await createAccount('custA', 'customer');
    const custB = await createAccount('custB', 'customer');

    // Spoofed header attack without JWT -> 401
    const spoofRes = await gwFetch('/fields', {
      method: 'POST',
      headers: { 'x-user-id': ownerA.id, 'x-user-role': 'owner', 'x-service-token': SERVICE_TOKEN },
      body: { nama: 'Spoof' },
    });
    assert(spoofRes.status === 401, `Expected 401 on spoofed header attack, got ${spoofRes.status}`);

    // Owner A creates venue + field
    const fieldRes = await gwFetch('/fields', {
      method: 'POST',
      token: ownerA.token,
      body: {
        venue: {
          nama: `GOR Chaos ${runId}`,
          alamat: 'Jl. Chaos No. 7',
          kota: 'Bandung',
          jam_buka: '17:00',
          jam_tutup: '21:00',
        },
        nama: 'Badminton VIP',
        jenis: 'badminton',
        tariff: { harga_reguler: 80000, harga_peak: 120000, peak_start: '18:00', peak_end: '21:00' },
      },
    });
    assert(fieldRes.status === 201, `Owner A POST /fields failed: ${JSON.stringify(fieldRes)}`);
    const fieldId = fieldRes.json.data.id;

    // Owner B IDOR attempt on Owner A's field -> 403
    const idorField = await gwFetch(`/fields/${fieldId}`, {
      method: 'PUT',
      token: ownerB.token,
      body: { nama: 'Dibajak Owner B' },
    });
    assert(idorField.status === 403, `Expected 403 on Owner B editing Owner A's field, got ${idorField.status}`);
    console.log('[PASS 3/7] Anti-spoofing (401) & cross-owner IDOR defense (403) via live API Gateway');

    // 4. LIVE CHAOS: Graceful Degradation on GET /katalog
    await stopService('pricing');
    const katNoPrice = await gwFetch(`/katalog?tanggal=${testDate}&jenis=badminton&kota=bandung`);
    assert(katNoPrice.status === 200, `Expected 200 degraded katalog when pricing down, got ${katNoPrice.status}`);
    assert(katNoPrice.json.data.degraded.pricing === true, 'Expected degraded.pricing=true');
    const fNoPrice = katNoPrice.json.data.lapangan.find((l) => l.field_id === fieldId);
    assert(fNoPrice.slot_kosong.length === 4 && fNoPrice.slot_kosong.every((s) => s.harga === null && s.status === 'tersedia'),
      'Expected 4 open slots with harga=null when pricing-service is down');
    await startService('pricing');

    await stopService('booking');
    const katNoBook = await gwFetch(`/katalog?tanggal=${testDate}&jenis=badminton&kota=bandung`);
    assert(katNoBook.status === 200, `Expected 200 degraded katalog when booking down, got ${katNoBook.status}`);
    assert(katNoBook.json.data.degraded.booking === true, 'Expected degraded.booking=true');
    const fNoBook = katNoBook.json.data.lapangan.find((l) => l.field_id === fieldId);
    assert(fNoBook.slot_kosong.every((s) => s.status === 'belum bisa dicek'),
      'Expected ALL slots marked "belum bisa dicek" when booking-service is down');
    await startService('booking');
    console.log('[PASS 4/7] LIVE CHAOS Graceful Degradation verified (pricing down -> null price; booking down -> "belum bisa dicek")');

    // 5. LIVE CHAOS: Saga Rollback when payment-service is down -> slot immediately unlocked!
    await stopService('payment');
    const sagaFail = await gwFetch('/reservasi', {
      method: 'POST',
      token: custA.token,
      body: { field_id: fieldId, tanggal: testDate, jam_mulai: '18:00', durasi_jam: 1 },
    });
    assert(sagaFail.status === 503, `Expected 503 when payment-service down, got ${sagaFail.status}`);

    await startService('payment');
    const sagaRecover = await gwFetch('/reservasi', {
      method: 'POST',
      token: custA.token,
      body: { field_id: fieldId, tanggal: testDate, jam_mulai: '18:00', durasi_jam: 1 },
    });
    assert(sagaRecover.status === 201, `Expected 201 immediately after Saga rollback, got ${sagaRecover.status}`);
    const booking1 = sagaRecover.json.data;
    createdOrderIds.push(booking1.order_id);

    // Customer B IDOR on Customer A's booking & payment -> 403
    const idorBook = await gwFetch(`/reservasi/${booking1.id}`, { token: custB.token });
    assert(idorBook.status === 403, `Expected 403 for custB reading custA booking, got ${idorBook.status}`);
    const idorPay = await gwFetch(`/payments/booking/${booking1.id}`, { token: custB.token });
    assert(idorPay.status === 403, `Expected 403 for custB reading custA payment, got ${idorPay.status}`);
    console.log('[PASS 5/7] LIVE CHAOS Saga rollback unlocked slot immediately & Customer IDOR blocked (403)');

    // 6. Webhook Security (bad sig 403, bad amount 400, valid settlement 200, duplicate 200 -> strictly 1 email!)
    const badSig = await gwFetch('/payments/webhook', {
      method: 'POST',
      body: {
        order_id: booking1.order_id,
        status_code: '200',
        gross_amount: '60000.00',
        signature_key: 'f'.repeat(128),
        transaction_status: 'settlement',
      },
    });
    assert(badSig.status === 403, `Expected 403 on forged webhook signature, got ${badSig.status}`);

    const wrongAmtSig = computeMidtransSignature({
      orderId: booking1.order_id,
      statusCode: '200',
      grossAmount: '59000.00',
      serverKey: MOCK_SERVER_KEY,
    });
    const badAmt = await gwFetch('/payments/webhook', {
      method: 'POST',
      body: {
        order_id: booking1.order_id,
        status_code: '200',
        gross_amount: '59000.00',
        signature_key: wrongAmtSig,
        transaction_status: 'settlement',
      },
    });
    assert(badAmt.status === 400, `Expected 400 on mismatched amount, got ${badAmt.status}`);

    const goodSig = computeMidtransSignature({
      orderId: booking1.order_id,
      statusCode: '200',
      grossAmount: '60000.00',
      serverKey: MOCK_SERVER_KEY,
    });
    const wh1 = await gwFetch('/payments/webhook', {
      method: 'POST',
      body: {
        order_id: booking1.order_id,
        status_code: '200',
        gross_amount: '60000.00',
        signature_key: goodSig,
        transaction_status: 'settlement',
        payment_type: 'qris',
      },
    });
    const wh2 = await gwFetch('/payments/webhook', {
      method: 'POST',
      body: {
        order_id: booking1.order_id,
        status_code: '200',
        gross_amount: '60000.00',
        signature_key: goodSig,
        transaction_status: 'settlement',
        payment_type: 'qris',
      },
    });
    assert(wh1.status === 200 && wh1.json.data.outcome === 'CONFIRMED', 'First webhook must CONFIRMED');
    assert(wh2.status === 200 && wh2.json.data.outcome === 'DUPLICATE_PAID_IGNORED', 'Duplicate webhook must be ignored');

    await new Promise((r) => setTimeout(r, 800));
    const mRes1 = await fetch(`http://127.0.0.1:${MAILPIT_PORT}/api/v1/search?query=${encodeURIComponent(booking1.order_id)}`);
    const mJson1 = await mRes1.json();
    assert(mJson1.messages.length === 1, `Expected strictly 1 e-ticket email in Mailpit, got ${mJson1.messages.length}`);
    mailpitIdsToDelete.push(...mJson1.messages.map((m) => m.ID));
    console.log('[PASS 6/7] Live webhook SHA-512 (403/400/200) & duplicate idempotency (strictly 1 email in Mailpit)');

    // 7. LIVE CRON Auto-Expire (2s tick) + Rebooking Freed Slot + Late Payment NEEDS_MANUAL_REFUND + Forged Laporan Owner Check
    const resExpire = await gwFetch('/reservasi', {
      method: 'POST',
      token: custB.token,
      body: { field_id: fieldId, tanggal: testDate, jam_mulai: '19:00', durasi_jam: 1 },
    });
    assert(resExpire.status === 201, 'Booking 2 creation failed');
    const booking2 = resExpire.json.data;
    createdOrderIds.push(booking2.order_id);
    midtransStatusMap.set(booking2.order_id, '404');

    // Backdate expires_at to trigger live node-cron inside live booking-service!
    const bookingAdmin = new pg.Pool({ connectionString: `${process.env.POSTGRES_ADMIN_BASE_URL}/booking_db` });
    await bookingAdmin.query(`UPDATE bookings SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [booking2.id]);
    await bookingAdmin.end();

    // Poll until live node-cron marks booking2 EXPIRED (max 8s)
    let expiredStatus = 'PENDING';
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setTimeout(r, 400));
      const check = await gwFetch(`/reservasi/${booking2.id}`, { token: custB.token });
      if (check.json?.data?.status === 'EXPIRED') {
        expiredStatus = 'EXPIRED';
        break;
      }
    }
    assert(expiredStatus === 'EXPIRED', 'Live node-cron did not expire unpaid booking in time');

    // Verify cancellation email arrived in Mailpit
    await new Promise((r) => setTimeout(r, 500));
    const mRes2 = await fetch(`http://127.0.0.1:${MAILPIT_PORT}/api/v1/search?query=${encodeURIComponent(booking2.order_id)}`);
    const mJson2 = await mRes2.json();
    assert(mJson2.messages.length === 1, `Expected 1 cancellation email in Mailpit, got ${mJson2.messages.length}`);
    mailpitIdsToDelete.push(...mJson2.messages.map((m) => m.ID));

    // Slot 19:00 is now freed -> Customer A can rebook it!
    const rebook = await gwFetch('/reservasi', {
      method: 'POST',
      token: custA.token,
      body: { field_id: fieldId, tanggal: testDate, jam_mulai: '19:00', durasi_jam: 1 },
    });
    assert(rebook.status === 201, `Expected 201 rebooking freed slot 19:00, got ${rebook.status}`);
    createdOrderIds.push(rebook.json.data.order_id);

    // Late settlement webhook for EXPIRED booking2 -> NEEDS_MANUAL_REFUND (booking2 stays EXPIRED!)
    const lateSig = computeMidtransSignature({
      orderId: booking2.order_id,
      statusCode: '200',
      grossAmount: '60000.00',
      serverKey: MOCK_SERVER_KEY,
    });
    const lateWh = await gwFetch('/payments/webhook', {
      method: 'POST',
      body: {
        order_id: booking2.order_id,
        status_code: '200',
        gross_amount: '60000.00',
        signature_key: lateSig,
        transaction_status: 'settlement',
      },
    });
    assert(lateWh.status === 200 && lateWh.json.data.status === 'NEEDS_MANUAL_REFUND',
      `Expected NEEDS_MANUAL_REFUND on late payment, got ${JSON.stringify(lateWh)}`);

    // Verify Laporan Owner A shows DP=60000 (booking1) & manual_refund=1 (booking2),
    // AND Owner B passing forged ?owner_id=ownerA gets ZERO data from Owner A!
    const lapA = await gwFetch(`/laporan?dari=2026-01-01&sampai=2028-12-31`, { token: ownerA.token });
    assert(
      lapA.status === 200 &&
        lapA.json.data.ringkasan.total_dp_diterima === 60000 &&
        lapA.json.data.ringkasan.jumlah_perlu_refund_manual === 1 &&
        lapA.json.data.ringkasan.total_jam_terpakai === 1,
      `Unexpected Owner A laporan: ${JSON.stringify(lapA.json)}`
    );

    const lapBForge = await gwFetch(`/laporan?dari=2026-01-01&sampai=2028-12-31&owner_id=${ownerA.id}`, {
      token: ownerB.token,
    });
    assert(
      lapBForge.status === 200 &&
        lapBForge.json.data.owner_id === ownerB.id &&
        lapBForge.json.data.ringkasan.total_lapangan === 0 &&
        lapBForge.json.data.ringkasan.total_dp_diterima === 0,
      `SECURITY BREACH: Owner B saw Owner A report: ${JSON.stringify(lapBForge.json)}`
    );

    console.log('[PASS 7/7] Live node-cron auto-expire -> email -> freed slot -> late payment NEEDS_MANUAL_REFUND & anti-IDOR laporan verified!');
  } finally {
    for (const child of procs.values()) {
      if (!child.killed) child.kill('SIGTERM');
    }
    await new Promise((r) => mockMidtransServer.close(r));

    if (mailpitIdsToDelete.length > 0) {
      await fetch(`http://127.0.0.1:${MAILPIT_PORT}/api/v1/messages`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ IDs: mailpitIdsToDelete }),
      }).catch(() => {});
    }

    const cleanup = [
      { db: 'user_db', sql: 'DELETE FROM users WHERE id = ANY($1::uuid[])', params: [createdUserIds] },
      { db: 'venue_db', sql: 'DELETE FROM venues WHERE owner_id = ANY($1::uuid[])', params: [createdOwnerIds] },
      { db: 'booking_db', sql: 'DELETE FROM bookings WHERE owner_id = ANY($1::uuid[])', params: [createdOwnerIds] },
      { db: 'payment_db', sql: 'DELETE FROM payments WHERE owner_id = ANY($1::uuid[])', params: [createdOwnerIds] },
      { db: 'payment_db', sql: 'DELETE FROM webhook_logs WHERE order_id = ANY($1::text[])', params: [createdOrderIds] },
    ];
    for (const c of cleanup) {
      if (!c.params[0] || c.params[0].length === 0) continue;
      const p = new pg.Pool({ connectionString: `${process.env.POSTGRES_ADMIN_BASE_URL}/${c.db}` });
      await p.query(c.sql, c.params).catch(() => {});
      await p.end();
    }
  }
}

main().catch((err) => {
  console.error('[CHAOS E2E FAIL]', err.message);
  process.exit(1);
});

