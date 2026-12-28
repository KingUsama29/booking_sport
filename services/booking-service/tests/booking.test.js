import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import request from 'supertest';
import { AppError, createDbPool, loadRootEnv } from '@booking-sport/shared';
import { createApp } from '../src/app.js';

loadRootEnv();

const SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN || 'test-internal-service-token-123456';
const OWNER_ID = randomUUID();
const FIELD_ID = randomUUID();
const CUSTOMER_A = randomUUID();
const CUSTOMER_B = randomUUID();
const TEST_DATE = '2028-06-15';

describe('booking-service integration (booking_db + btree_gist + Saga + cron)', () => {
  let pool;
  let adminPool;
  let paymentCreateShouldFail = false;
  let reconcileOutcomeByOrder = new Map();
  let notificationCalls = [];
  let app;

  const mockField = {
    id: FIELD_ID,
    venue_id: randomUUID(),
    owner_id: OWNER_ID,
    nama: 'Futsal Sintetis 1',
    jenis: 'futsal',
    is_active: true,
    venue: {
      nama: 'GOR Bintang',
      alamat: 'Jl. Olahraga 1',
      kota: 'Bandung',
      jam_buka: '08:00',
      jam_tutup: '22:00',
    },
    tariff: {
      harga_reguler: 100000,
      harga_peak: 150000,
      peak_start: '18:00',
      peak_end: '22:00',
    },
  };

  beforeAll(() => {
    pool = createDbPool({ connectionString: process.env.BOOKING_DB_URL });
    adminPool = new pg.Pool({
      connectionString: `${process.env.POSTGRES_ADMIN_BASE_URL}/booking_db`,
    });

    const mockVenueClient = {
      async get(path) {
        if (path === `/fields/${FIELD_ID}`) {
          return { status: 200, data: { data: mockField } };
        }
        throw new AppError(404, 'FIELD_NOT_FOUND', 'Lapangan tidak ditemukan');
      },
    };

    const mockPricingClient = {
      async post(_path, body) {
        const startHour = Number(body.jam_mulai.slice(0, 2));
        let total = 0;
        const breakdown = [];
        for (let h = startHour; h < startHour + body.durasi_jam; h += 1) {
          const isPeak = h >= 18 && h < 22;
          const harga = isPeak ? body.tariff.harga_peak : body.tariff.harga_reguler;
          total += harga;
          breakdown.push({ jam: `${String(h).padStart(2, '0')}:00-${String(h + 1).padStart(2, '0')}:00`, tipe: isPeak ? 'peak' : 'reguler', harga });
        }
        const dp = Math.ceil(total * 0.5);
        return {
          status: 200,
          data: { data: { total_amount: total, dp_amount: dp, breakdown } },
        };
      },
    };

    const mockPaymentClient = {
      async post(path, body) {
        if (path === '/internal/payments') {
          if (paymentCreateShouldFail) {
            throw new AppError(503, 'MIDTRANS_UNAVAILABLE', 'Midtrans down');
          }
          return {
            status: 201,
            data: {
              data: {
                order_id: body.order_id,
                amount: body.amount,
                status: 'PENDING',
                snap_token: `tok-${body.order_id}`,
                redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/${body.order_id}`,
              },
            },
          };
        }
        if (path.endsWith('/reconcile-expire')) {
          const orderId = path.split('/')[3];
          const behavior = reconcileOutcomeByOrder.get(orderId);
          if (behavior === 'ERROR') {
            throw new AppError(503, 'MIDTRANS_UNAVAILABLE', 'Midtrans unreachable');
          }
          return { status: 200, data: { data: { outcome: behavior || 'EXPIRED' } } };
        }
        throw new Error(`Unexpected paymentClient path: ${path}`);
      },
    };

    const mockNotificationClient = {
      async post(_path, body) {
        notificationCalls.push(body);
        return { status: 200, data: { data: { delivered: true } } };
      },
    };

    app = createApp({
      pool,
      venueClient: mockVenueClient,
      pricingClient: mockPricingClient,
      paymentClient: mockPaymentClient,
      notificationClient: mockNotificationClient,
      cronGraceSeconds: 0,
      serviceToken: SERVICE_TOKEN,
    });
  });

  afterAll(async () => {
    await adminPool.query('DELETE FROM bookings WHERE field_id = $1', [FIELD_ID]);
    await pool.end();
    await adminPool.end();
  });

  it('prevents concurrent double-booking via PostgreSQL btree_gist (exactly 1 x 201 and 1 x 409) & allows adjacent half-open slots', async () => {
    const reqPayload = {
      field_id: FIELD_ID,
      tanggal: TEST_DATE,
      jam_mulai: '19:00',
      durasi_jam: 2,
      // Forged client price fields MUST be ignored by server-side pricing
      total_amount: 1000,
      dp_amount: 500,
    };

    const [res1, res2] = await Promise.all([
      request(app)
        .post('/reservasi')
        .set('X-Service-Token', SERVICE_TOKEN)
        .set('x-user-id', CUSTOMER_A)
        .set('x-user-role', 'customer')
        .set('x-user-email', 'a@example.com')
        .set('x-user-name', 'Customer A')
        .send(reqPayload),
      request(app)
        .post('/reservasi')
        .set('X-Service-Token', SERVICE_TOKEN)
        .set('x-user-id', CUSTOMER_B)
        .set('x-user-role', 'customer')
        .set('x-user-email', 'b@example.com')
        .set('x-user-name', 'Customer B')
        .send(reqPayload),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winner = res1.status === 201 ? res1 : res2;
    const loser = res1.status === 409 ? res1 : res2;

    expect(loser.body.error.code).toBe('SLOT_CONFLICT');
    // Server-side peak calculation: 2h * 150,000 = 300,000; 50% DP = 150,000
    expect(winner.body.data.total_amount).toBe(300000);
    expect(winner.body.data.dp_amount).toBe(150000);
    expect(winner.body.data.status).toBe('PENDING');
    expect(winner.body.data.payment.redirect_url).toContain(winner.body.data.order_id);

    // Adjacent half-open slot [21:00, 22:00) MUST succeed!
    const adjacent = await request(app)
      .post('/reservasi')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', CUSTOMER_B)
      .set('x-user-role', 'customer')
      .set('x-user-email', 'b@example.com')
      .set('x-user-name', 'Customer B')
      .send({
        field_id: FIELD_ID,
        tanggal: TEST_DATE,
        jam_mulai: '21:00',
        durasi_jam: 1,
      });
    expect(adjacent.status).toBe(201);

    // Anti-IDOR: Customer A cannot read Customer B's adjacent reservation; Owner CAN
    const idorRead = await request(app)
      .get(`/reservasi/${adjacent.body.data.id}`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', CUSTOMER_A)
      .set('x-user-role', 'customer');
    expect(idorRead.status).toBe(403);

    const ownerRead = await request(app)
      .get(`/reservasi/${adjacent.body.data.id}`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', OWNER_ID)
      .set('x-user-role', 'owner');
    expect(ownerRead.status).toBe(200);

    // Internal occupied slots MUST be PII-free
    const occRes = await request(app)
      .get(`/internal/bookings/occupied-slots?tanggal=${TEST_DATE}&field_ids=${FIELD_ID}`)
      .set('X-Service-Token', SERVICE_TOKEN);
    expect(occRes.status).toBe(200);
    expect(occRes.body.data).toHaveLength(2);
    for (const slot of occRes.body.data) {
      expect(slot.user_id).toBeUndefined();
      expect(slot.customer_name).toBeUndefined();
      expect(slot.customer_email).toBeUndefined();
    }
  });

  it('executes Saga rollback to FAILED when payment-service fails, immediately unlocking the slot', async () => {
    paymentCreateShouldFail = true;
    const failed = await request(app)
      .post('/reservasi')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', CUSTOMER_A)
      .set('x-user-role', 'customer')
      .set('x-user-email', 'a@example.com')
      .set('x-user-name', 'Customer A')
      .send({
        field_id: FIELD_ID,
        tanggal: TEST_DATE,
        jam_mulai: '10:00',
        durasi_jam: 1,
      });
    expect(failed.status).toBe(503);

    // Immediately re-book exact same slot once payment-service recovers -> MUST succeed (not 409!)
    paymentCreateShouldFail = false;
    const retried = await request(app)
      .post('/reservasi')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', CUSTOMER_B)
      .set('x-user-role', 'customer')
      .set('x-user-email', 'b@example.com')
      .set('x-user-name', 'Customer B')
      .send({
        field_id: FIELD_ID,
        tanggal: TEST_DATE,
        jam_mulai: '10:00',
        durasi_jam: 1,
      });
    expect(retried.status).toBe(201);
  });

  it('handles idempotent confirmation (1 email only) and cron reconciliation (EXPIRED frees slot, delayed PAID confirms, error defers)', async () => {
    // Create 3 bookings on distinct hours: 12:00 (confirm), 13:00 (cron expire), 14:00 (cron delayed paid), 15:00 (cron error defer)
    const createSlot = async (hour) => {
      const r = await request(app)
        .post('/reservasi')
        .set('X-Service-Token', SERVICE_TOKEN)
        .set('x-user-id', CUSTOMER_A)
        .set('x-user-role', 'customer')
        .set('x-user-email', 'a@example.com')
        .set('x-user-name', 'Customer A')
        .send({
          field_id: FIELD_ID,
          tanggal: TEST_DATE,
          jam_mulai: `${String(hour).padStart(2, '0')}:00`,
          durasi_jam: 1,
        });
      expect(r.status).toBe(201);
      return r.body.data;
    };

    const bConfirm = await createSlot(12);
    const bExpire = await createSlot(13);
    const bDelayedPaid = await createSlot(14);
    const bDeferred = await createSlot(15);

    // Test idempotent confirm -> only 1 email dispatched
    notificationCalls = [];
    const c1 = await request(app)
      .post(`/internal/bookings/${bConfirm.id}/confirm`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({ order_id: bConfirm.order_id });
    expect(c1.status).toBe(200);
    expect(c1.body.data.transitioned).toBe(true);

    const c2 = await request(app)
      .post(`/internal/bookings/${bConfirm.id}/confirm`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({ order_id: bConfirm.order_id });
    expect(c2.status).toBe(200);
    expect(c2.body.data.already_confirmed).toBe(true);

    await new Promise((r) => setTimeout(r, 80));
    expect(notificationCalls.filter((n) => n.data.order_id === bConfirm.order_id)).toHaveLength(1);

    // Force expires_at into the past for the 3 remaining bookings so cron picks them up
    await adminPool.query(
      `UPDATE bookings SET expires_at = NOW() - INTERVAL '2 minutes' WHERE id = ANY($1::uuid[])`,
      [[bExpire.id, bDelayedPaid.id, bDeferred.id]]
    );

    reconcileOutcomeByOrder.set(bExpire.order_id, 'EXPIRED');
    reconcileOutcomeByOrder.set(bDelayedPaid.order_id, 'PAID');
    reconcileOutcomeByOrder.set(bDeferred.order_id, 'ERROR');

    const summary = await app.locals.bookingService.reconcileExpiredBookings();
    expect(summary.expired).toBeGreaterThanOrEqual(1);
    expect(summary.confirmed).toBeGreaterThanOrEqual(1);
    expect(summary.deferred).toBeGreaterThanOrEqual(1);

    // Verify states
    const afterExpire = await request(app)
      .get(`/reservasi/${bExpire.id}`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', CUSTOMER_A)
      .set('x-user-role', 'customer');
    expect(afterExpire.body.data.status).toBe('EXPIRED');

    // Late webhook confirmation on EXPIRED booking MUST return 409 ALREADY_EXPIRED
    const lateConfirm = await request(app)
      .post(`/internal/bookings/${bExpire.id}/confirm`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({ order_id: bExpire.order_id });
    expect(lateConfirm.status).toBe(409);
    expect(lateConfirm.body.error.code).toBe('ALREADY_EXPIRED');

    // Slot 13:00 is now released -> new booking MUST succeed!
    const rebookFreed = await createSlot(13);
    expect(rebookFreed.status).toBe('PENDING');

    const afterDelayed = await request(app)
      .get(`/reservasi/${bDelayedPaid.id}`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', CUSTOMER_A)
      .set('x-user-role', 'customer');
    expect(afterDelayed.body.data.status).toBe('CONFIRMED');

    const afterDeferred = await request(app)
      .get(`/reservasi/${bDeferred.id}`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', CUSTOMER_A)
      .set('x-user-role', 'customer');
    expect(afterDeferred.body.data.status).toBe('PENDING');
  });

  it('rejects slots outside venue operating hours (07:00) and past dates', async () => {
    const tooEarly = await request(app)
      .post('/reservasi')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', CUSTOMER_A)
      .set('x-user-role', 'customer')
      .set('x-user-email', 'a@example.com')
      .set('x-user-name', 'Customer A')
      .send({
        field_id: FIELD_ID,
        tanggal: TEST_DATE,
        jam_mulai: '07:00',
        durasi_jam: 1,
      });
    expect(tooEarly.status).toBe(400);
    expect(tooEarly.body.error.code).toBe('OUTSIDE_OPERATING_HOURS');

    const pastDate = await request(app)
      .post('/reservasi')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', CUSTOMER_A)
      .set('x-user-role', 'customer')
      .set('x-user-email', 'a@example.com')
      .set('x-user-name', 'Customer A')
      .send({
        field_id: FIELD_ID,
        tanggal: '2020-01-01',
        jam_mulai: '10:00',
        durasi_jam: 1,
      });
    expect(pastDate.status).toBe(400);
    expect(pastDate.body.error.code).toBe('PAST_SLOT_NOT_ALLOWED');
  });

  it('survives 10-way concurrent overlapping booking storm (strictly 1 x 201, 9 x 409, zero 500/deadlock) and simultaneous confirm vs expire race', async () => {
    const stormDate = '2028-06-16';
    // 10 simultaneous overlapping requests (5 requesting 18:00-20:00, 5 requesting 19:00-21:00)
    const requests = Array.from({ length: 10 }, (_, idx) =>
      request(app)
        .post('/reservasi')
        .set('X-Service-Token', SERVICE_TOKEN)
        .set('x-user-id', idx % 2 === 0 ? CUSTOMER_A : CUSTOMER_B)
        .set('x-user-role', 'customer')
        .set('x-user-email', `storm${idx}@example.com`)
        .set('x-user-name', `Storm User ${idx}`)
        .send({
          field_id: FIELD_ID,
          tanggal: stormDate,
          jam_mulai: idx % 2 === 0 ? '18:00' : '19:00',
          durasi_jam: 2,
        })
    );

    const results = await Promise.all(requests);
    const created = results.filter((r) => r.status === 201);
    const conflicts = results.filter((r) => r.status === 409 && r.body.error.code === 'SLOT_CONFLICT');
    const serverErrors = results.filter((r) => r.status >= 500);

    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(9);
    expect(serverErrors).toHaveLength(0);

    // Simultaneous confirm vs expire race on the single winner -> strictly 1 x 200 and 1 x 409, strictly 1 email!
    const winner = created[0].body.data;
    notificationCalls = [];

    const [confirmRes, expireRes] = await Promise.all([
      request(app)
        .post(`/internal/bookings/${winner.id}/confirm`)
        .set('X-Service-Token', SERVICE_TOKEN)
        .send({ order_id: winner.order_id }),
      request(app)
        .post(`/internal/bookings/${winner.id}/expire`)
        .set('X-Service-Token', SERVICE_TOKEN)
        .send({ order_id: winner.order_id }),
    ]);

    const raceStatuses = [confirmRes.status, expireRes.status].sort();
    expect(raceStatuses).toEqual([200, 409]);

    await new Promise((r) => setTimeout(r, 80));
    expect(notificationCalls.filter((n) => n.data.order_id === winner.order_id)).toHaveLength(1);
  });
});

