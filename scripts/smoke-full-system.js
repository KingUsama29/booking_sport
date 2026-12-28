import { spawn } from 'node:child_process';
import express from 'express';
import pg from 'pg';
import { loadRootEnv } from '../packages/shared/src/index.js';
import { computeMidtransSignature } from '../services/payment-service/src/services/paymentService.js';

loadRootEnv();

const MAILPIT_PORT = process.env.MAILPIT_UI_PORT || 8025;
const MOCK_SERVER_KEY = 'SB-Mid-server-FULL-E2E-SMOKE-KEY-123';
const GATEWAY_BASE = `http://127.0.0.1:${process.env.API_GATEWAY_PORT || 3000}`;

const SERVICES = [
  { name: 'api-gateway', entry: 'services/api-gateway/src/server.js', port: Number(process.env.API_GATEWAY_PORT || 3000) },
  { name: 'auth-service', entry: 'services/auth-service/src/server.js', port: Number(process.env.AUTH_SERVICE_PORT || 3001) },
  { name: 'pricing-service', entry: 'services/pricing-service/src/server.js', port: Number(process.env.PRICING_SERVICE_PORT || 3002) },
  { name: 'notification-service', entry: 'services/notification-service/src/server.js', port: Number(process.env.NOTIFICATION_SERVICE_PORT || 3003) },
  { name: 'user-service', entry: 'services/user-service/src/server.js', port: Number(process.env.USER_SERVICE_PORT || 3004) },
  { name: 'venue-service', entry: 'services/venue-service/src/server.js', port: Number(process.env.VENUE_SERVICE_PORT || 3005) },
  { name: 'booking-service', entry: 'services/booking-service/src/server.js', port: Number(process.env.BOOKING_SERVICE_PORT || 3006) },
  { name: 'payment-service', entry: 'services/payment-service/src/server.js', port: Number(process.env.PAYMENT_SERVICE_PORT || 3007) },
  { name: 'katalog-aggregator', entry: 'services/katalog-aggregator/src/server.js', port: Number(process.env.KATALOG_AGGREGATOR_PORT || 3008) },
  { name: 'laporan-aggregator', entry: 'services/laporan-aggregator/src/server.js', port: Number(process.env.LAPORAN_AGGREGATOR_PORT || 3009) },
];

async function waitForReady(port, name, retries = 40) {
  for (let i = 1; i <= retries; i += 1) {
    try {
      const h = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1000) });
      const r = await fetch(`http://127.0.0.1:${port}/readyz`, { signal: AbortSignal.timeout(1000) });
      if (h.ok && r.ok) {
        return;
      }
    } catch {
      // retry
    }
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error(`${name} (:${port}) failed to become ready`);
}

async function gwFetch(path, { method = 'GET', token = null, body = undefined } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${GATEWAY_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, headers: res.headers };
}

async function main() {
  const children = [];
  const runId = Date.now();
  const ownerEmail = `e2e_owner_${runId}@example.com`;
  const custEmail = `e2e_cust_${runId}@example.com`;
  const testDate = '2028-08-20';
  let ownerId = null;
  let custId = null;
  let orderId = null;

  // Local stub simulating Midtrans Sandbox Snap API for deterministic CI/smoke execution
  const mockMidtransApp = express();
  mockMidtransApp.use(express.json());
  mockMidtransApp.post('/snap/v1/transactions', (req, res) => {
    const expectedAuth = `Basic ${Buffer.from(`${MOCK_SERVER_KEY}:`).toString('base64')}`;
    if (req.headers.authorization !== expectedAuth) {
      return res.status(401).json({ status_code: '401', status_message: 'Bad auth' });
    }
    const oid = req.body.transaction_details.order_id;
    return res.status(201).json({
      token: `snap-e2e-${oid}`,
      redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/snap-e2e-${oid}`,
    });
  });
  const mockMidtransServer = await new Promise((resolve) => {
    const s = mockMidtransApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const midtransPort = mockMidtransServer.address().port;

  try {
    for (const svc of SERVICES) {
      const childEnv = {
        ...process.env,
        LOG_LEVEL: 'error',
        MIDTRANS_SERVER_KEY: MOCK_SERVER_KEY,
        MIDTRANS_SNAP_URL: `http://127.0.0.1:${midtransPort}/snap/v1/transactions`,
        MIDTRANS_API_BASE_URL: `http://127.0.0.1:${midtransPort}`,
      };
      const child = spawn(process.execPath, [svc.entry], {
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stderrBuf = '';
      child.stderr.on('data', (d) => {
        stderrBuf += d.toString();
      });
      child.on('exit', (code) => {
        if (code && code !== 0 && !child.killed) {
          console.error(`[CRASH] ${svc.name} exited ${code}: ${stderrBuf}`);
        }
      });
      children.push(child);
    }

    await Promise.all(SERVICES.map((s) => waitForReady(s.port, s.name)));
    console.log('[PASS] ALL 10 SERVICES (1 API Gateway + 9 Microservices) /healthz & /readyz -> 200 OK');

    // Proses 6.1: Daftar & Login (Owner & Customer)
    const regOwner = await gwFetch('/users', {
      method: 'POST',
      body: { nama: 'Pemilik GOR E2E', email: ownerEmail, password: 'Password123!', role: 'owner' },
    });
    if (regOwner.status !== 201) throw new Error(`Register owner failed: ${JSON.stringify(regOwner)}`);
    ownerId = regOwner.json.data.id;

    const regCust = await gwFetch('/users', {
      method: 'POST',
      body: { nama: 'Pelanggan E2E', email: custEmail, password: 'Password123!', role: 'customer' },
    });
    if (regCust.status !== 201) throw new Error(`Register customer failed: ${JSON.stringify(regCust)}`);
    custId = regCust.json.data.id;

    const loginOwner = await gwFetch('/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Password123!' },
    });
    const loginCust = await gwFetch('/auth/login', {
      method: 'POST',
      body: { email: custEmail, password: 'Password123!' },
    });
    if (loginOwner.status !== 200 || loginCust.status !== 200) {
      throw new Error('Login failed via API Gateway');
    }
    const ownerToken = loginOwner.json.data.access_token;
    const custToken = loginCust.json.data.access_token;

    const meRes = await gwFetch('/users/me', { token: custToken });
    if (meRes.status !== 200 || meRes.json.data.id !== custId) throw new Error('GET /users/me failed');
    console.log('[PASS] Proses 6.1: Daftar, Login RS256, dan GET /users/me lewat API Gateway');

    // Proses 6.6: Kelola Data Lapangan (RBAC customer -> 403, owner -> 201)
    const custFieldTry = await gwFetch('/fields', {
      method: 'POST',
      token: custToken,
      body: {
        venue: { nama: 'Illegal', alamat: 'Jl. X 123', kota: 'Bandung', jam_buka: '08:00', jam_tutup: '22:00' },
        nama: 'Lap Illegal',
        jenis: 'futsal',
        tariff: { harga_reguler: 100000, harga_peak: 150000, peak_start: '18:00', peak_end: '22:00' },
      },
    });
    if (custFieldTry.status !== 403) throw new Error(`Expected 403 for customer POST /fields, got ${custFieldTry.status}`);

    const fieldCreated = await gwFetch('/fields', {
      method: 'POST',
      token: ownerToken,
      body: {
        venue: {
          nama: `GOR E2E ${runId}`,
          alamat: 'Jl. Stadion No. 1',
          kota: 'Bandung',
          jam_buka: '17:00',
          jam_tutup: '21:00',
        },
        nama: 'Futsal Premium 1',
        jenis: 'futsal',
        tariff: { harga_reguler: 100000, harga_peak: 150000, peak_start: '18:00', peak_end: '22:00' },
      },
    });
    if (fieldCreated.status !== 201) throw new Error(`Owner POST /fields failed: ${JSON.stringify(fieldCreated)}`);
    const fieldId = fieldCreated.json.data.id;
    console.log('[PASS] Proses 6.6: RBAC owner-only POST /fields berhasil & customer ditolak 403');

    // Proses 6.2: Cari Lapangan & Cek Slot via Katalog Aggregator (public, tanpa JWT)
    const katBefore = await gwFetch(`/katalog?tanggal=${testDate}&jenis=futsal&kota=bandung`);
    if (katBefore.status !== 200) throw new Error(`GET /katalog failed: ${JSON.stringify(katBefore)}`);
    const targetFieldKat = katBefore.json.data.lapangan.find((l) => l.field_id === fieldId);
    if (!targetFieldKat || targetFieldKat.slot_kosong.length !== 4) {
      throw new Error(`Expected 4 open slots in katalog, got ${JSON.stringify(targetFieldKat)}`);
    }
    console.log('[PASS] Proses 6.2: GET /katalog publik menggabungkan Venue + Booking + Pricing (4 slot tersedia)');

    // Proses 6.3: Buat Reservasi 17:00-19:00 (1h reguler 100k + 1h peak 150k = 250k, DP 125k) + Concurrent 409!
    const [r1, r2] = await Promise.all([
      gwFetch('/reservasi', {
        method: 'POST',
        token: custToken,
        body: { field_id: fieldId, tanggal: testDate, jam_mulai: '17:00', durasi_jam: 2 },
      }),
      gwFetch('/reservasi', {
        method: 'POST',
        token: custToken,
        body: { field_id: fieldId, tanggal: testDate, jam_mulai: '17:00', durasi_jam: 2 },
      }),
    ]);
    const bookStatuses = [r1.status, r2.status].sort();
    if (bookStatuses[0] !== 201 || bookStatuses[1] !== 409) {
      throw new Error(`Expected concurrent [201, 409], got ${JSON.stringify(bookStatuses)}`);
    }
    const booking = (r1.status === 201 ? r1 : r2).json.data;
    orderId = booking.order_id;
    if (booking.total_amount !== 250000 || booking.dp_amount !== 125000 || !booking.payment.redirect_url) {
      throw new Error(`Unexpected booking calculation: ${JSON.stringify(booking)}`);
    }
    console.log('[PASS] Proses 6.3: Concurrent POST /reservasi -> 1x 201 (total=250k, DP=125k, redirect_url) & 1x 409 Conflict');

    // Verify katalog now shows ONLY 2 remaining open slots (19:00 & 20:00), zero PII
    const katAfter = await gwFetch(`/katalog?tanggal=${testDate}&jenis=futsal&kota=bandung`);
    const targetAfter = katAfter.json.data.lapangan.find((l) => l.field_id === fieldId);
    if (targetAfter.slot_kosong.length !== 2) {
      throw new Error(`Expected 2 remaining open slots, got ${targetAfter.slot_kosong.length}`);
    }
    console.log('[PASS] Proses 6.2 (re-check): Slot terisi 17:00-19:00 langsung hilang dari GET /katalog');

    // Proses 6.4: Konfirmasi Pembayaran lewat Webhook Midtrans (tanpa JWT, SHA-512 valid) -> Mailpit e-ticket!
    const sig = computeMidtransSignature({
      orderId,
      statusCode: '200',
      grossAmount: '125000.00',
      serverKey: MOCK_SERVER_KEY,
    });
    const whRes = await gwFetch('/payments/webhook', {
      method: 'POST',
      body: {
        order_id: orderId,
        status_code: '200',
        gross_amount: '125000.00',
        signature_key: sig,
        transaction_status: 'settlement',
        payment_type: 'qris',
      },
    });
    if (whRes.status !== 200 || whRes.json.data.outcome !== 'CONFIRMED') {
      throw new Error(`Webhook failed: ${JSON.stringify(whRes)}`);
    }

    // Verify booking is now CONFIRMED & e-ticket arrived in Mailpit
    const bookingDetail = await gwFetch(`/reservasi/${booking.id}`, { token: custToken });
    if (bookingDetail.status !== 200 || bookingDetail.json.data.status !== 'CONFIRMED') {
      throw new Error(`Expected CONFIRMED booking, got ${JSON.stringify(bookingDetail)}`);
    }
    let emailFound = null;
    for (let i = 0; i < 15; i += 1) {
      await new Promise((r) => setTimeout(r, 200));
      const mRes = await fetch(`http://127.0.0.1:${MAILPIT_PORT}/api/v1/search?query=${encodeURIComponent(orderId)}`);
      const mJson = await mRes.json();
      if (mJson.messages && mJson.messages.length > 0) {
        emailFound = mJson.messages;
        break;
      }
    }
    if (!emailFound) throw new Error('E-ticket email did not arrive in Mailpit');
    await fetch(`http://127.0.0.1:${MAILPIT_PORT}/api/v1/messages`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ IDs: emailFound.map((m) => m.ID) }),
    });
    console.log('[PASS] Proses 6.4: Webhook SHA-512 -> CONFIRMED -> E-Ticket diterima di Mailpit');

    // Proses 6.7: Laporan Pemilik (customer -> 403, owner -> 200 dengan jam_terpakai=2 & DP=125000)
    const custLap = await gwFetch(`/laporan?dari=2026-01-01&sampai=2028-12-31`, { token: custToken });
    if (custLap.status !== 403) throw new Error(`Expected 403 for customer GET /laporan, got ${custLap.status}`);

    const ownerLap = await gwFetch(`/laporan?dari=2026-01-01&sampai=2028-12-31`, { token: ownerToken });
    if (
      ownerLap.status !== 200 ||
      ownerLap.json.data.ringkasan.total_confirmed !== 1 ||
      ownerLap.json.data.ringkasan.total_jam_terpakai !== 2 ||
      ownerLap.json.data.ringkasan.total_dp_diterima !== 125000
    ) {
      throw new Error(`Unexpected laporan result: ${JSON.stringify(ownerLap)}`);
    }
    console.log('[PASS] Proses 6.7: GET /laporan owner-only (confirmed=1, jam_terpakai=2, total_dp=125000)');
  } finally {
    for (const child of children) {
      if (!child.killed) child.kill('SIGTERM');
    }
    await new Promise((resolve) => mockMidtransServer.close(resolve));

    // Clean up all E2E test rows from the 4 databases
    const dbs = [
      { db: 'user_db', sql: 'DELETE FROM users WHERE id = ANY($1::uuid[])', params: [[ownerId, custId].filter(Boolean)] },
      { db: 'venue_db', sql: 'DELETE FROM venues WHERE owner_id = $1', params: [ownerId] },
      { db: 'booking_db', sql: 'DELETE FROM bookings WHERE owner_id = $1', params: [ownerId] },
      { db: 'payment_db', sql: 'DELETE FROM payments WHERE owner_id = $1', params: [ownerId] },
    ];
    for (const item of dbs) {
      if (!ownerId) continue;
      const p = new pg.Pool({ connectionString: `${process.env.POSTGRES_ADMIN_BASE_URL}/${item.db}` });
      await p.query(item.sql, item.params).catch(() => {});
      if (item.db === 'payment_db' && orderId) {
        await p.query('DELETE FROM webhook_logs WHERE order_id = $1', [orderId]).catch(() => {});
      }
      await p.end();
    }
  }
}

main().catch((err) => {
  console.error('[FULL E2E FAIL]', err.message);
  process.exit(1);
});

