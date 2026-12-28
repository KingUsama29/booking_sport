import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import request from 'supertest';
import { AppError, createDbPool, loadRootEnv } from '@booking-sport/shared';
import { createApp } from '../src/app.js';
import { computeMidtransSignature } from '../src/services/paymentService.js';

loadRootEnv();

const SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN || 'test-internal-service-token-123456';
const TEST_SERVER_KEY = 'SB-Mid-server-TEST-UNIT-KEY-99999';
const OWNER_ID = randomUUID();
const FIELD_ID = randomUUID();
const USER_ID = randomUUID();
const OTHER_USER_ID = randomUUID();
const TEST_ORDER_PREFIX = `BOOK-PAYTEST-${Date.now()}`;

describe('payment-service integration (payment_db + Midtrans Snap & Webhook)', () => {
  let pool;
  let adminPool;
  let bookingConfirmCalls = [];
  let bookingConfirmBehavior = () => ({ status: 200, data: { data: { transitioned: true } } });
  let bookingExpireBehavior = () => ({ status: 200, data: { data: { transitioned: true } } });
  let midtransStatusBehavior = () => ({ notFound: true, status_code: '404', transaction_status: null });
  let midtransExpireBehavior = () => ({ expired: true, conflict412: false, status_code: '407' });
  let midtransExpireCalls = [];
  let app;

  beforeAll(() => {
    pool = createDbPool({ connectionString: process.env.PAYMENT_DB_URL });
    adminPool = new pg.Pool({
      connectionString: `${process.env.POSTGRES_ADMIN_BASE_URL}/payment_db`,
    });

    const mockMidtransClient = {
      async createSnapTransaction({ orderId }) {
        return {
          token: `snap-tok-${orderId}`,
          redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/${orderId}`,
        };
      },
      async getTransactionStatus(orderId) {
        return midtransStatusBehavior(orderId);
      },
      async expireTransaction(orderId) {
        midtransExpireCalls.push(orderId);
        return midtransExpireBehavior(orderId);
      },
    };

    const mockBookingClient = {
      async post(path, body) {
        if (path.endsWith('/confirm')) {
          bookingConfirmCalls.push({ path, body });
          return bookingConfirmBehavior(path, body);
        }
        if (path.endsWith('/expire')) {
          return bookingExpireBehavior(path, body);
        }
        throw new Error(`Unexpected bookingClient call: ${path}`);
      },
    };

    app = createApp({
      pool,
      midtransClient: mockMidtransClient,
      bookingClient: mockBookingClient,
      midtransServerKey: TEST_SERVER_KEY,
      serviceToken: SERVICE_TOKEN,
    });
  });

  afterAll(async () => {
    await adminPool.query('DELETE FROM webhook_logs WHERE order_id LIKE $1', [`${TEST_ORDER_PREFIX}%`]);
    await adminPool.query('DELETE FROM payments WHERE order_id LIKE $1', [`${TEST_ORDER_PREFIX}%`]);
    await pool.end();
    await adminPool.end();
  });

  it('creates idempotent Snap payment, enforces SHA-512, amount check, 503 retry, and idempotency', async () => {
    const bookingId = randomUUID();
    const orderId = `${TEST_ORDER_PREFIX}-01`;

    // 1. Create internal payment
    const created = await request(app)
      .post('/internal/payments')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderId,
        booking_id: bookingId,
        owner_id: OWNER_ID,
        field_id: FIELD_ID,
        user_id: USER_ID,
        amount: 75000,
        customer_name: 'Budi',
        customer_email: 'budi@example.com',
        field_name: 'Futsal 1',
      });
    expect(created.status).toBe(201);
    expect(created.body.data.redirect_url).toContain(orderId);

    // Idempotent second call with same booking_id returns same Snap session
    const createdAgain = await request(app)
      .post('/internal/payments')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderId,
        booking_id: bookingId,
        owner_id: OWNER_ID,
        field_id: FIELD_ID,
        user_id: USER_ID,
        amount: 75000,
      });
    expect(createdAgain.status).toBe(201);
    expect(createdAgain.body.data.id).toBe(created.body.data.id);

    // Anti-IDOR on GET /payments/booking/:bookingId
    const stranger = await request(app)
      .get(`/payments/booking/${bookingId}`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', OTHER_USER_ID)
      .set('x-user-role', 'customer');
    expect(stranger.status).toBe(403);

    const selfView = await request(app)
      .get(`/payments/booking/${bookingId}`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', USER_ID)
      .set('x-user-role', 'customer');
    expect(selfView.status).toBe(200);

    // 2. Tampered signature -> 403
    const badSig = await request(app)
      .post('/payments/webhook')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderId,
        status_code: '200',
        gross_amount: '75000.00',
        signature_key: '0'.repeat(128),
        transaction_status: 'settlement',
      });
    expect(badSig.status).toBe(403);
    expect(badSig.body.error.code).toBe('INVALID_WEBHOOK_SIGNATURE');

    // 3. Valid signature with mismatched gross_amount -> 400
    const badAmtSig = computeMidtransSignature({
      orderId,
      statusCode: '200',
      grossAmount: '50000.00',
      serverKey: TEST_SERVER_KEY,
    });
    const badAmt = await request(app)
      .post('/payments/webhook')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderId,
        status_code: '200',
        gross_amount: '50000.00',
        signature_key: badAmtSig,
        transaction_status: 'settlement',
      });
    expect(badAmt.status).toBe(400);
    expect(badAmt.body.error.code).toBe('AMOUNT_MISMATCH');

    // 4. Valid signature with raw decimal "75000.00", but booking-service is down -> MUST return 503
    const validSig = computeMidtransSignature({
      orderId,
      statusCode: '200',
      grossAmount: '75000.00',
      serverKey: TEST_SERVER_KEY,
    });
    bookingConfirmBehavior = () => {
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'booking-service down');
    };
    const retryNeeded = await request(app)
      .post('/payments/webhook')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderId,
        status_code: '200',
        gross_amount: '75000.00',
        signature_key: validSig,
        transaction_status: 'settlement',
        payment_type: 'qris',
      });
    expect(retryNeeded.status).toBe(503);

    // 5. Midtrans retries webhook when booking-service recovers -> 200 CONFIRMED
    bookingConfirmCalls = [];
    bookingConfirmBehavior = () => ({ status: 200, data: { data: { transitioned: true } } });
    const confirmed = await request(app)
      .post('/payments/webhook')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderId,
        status_code: '200',
        gross_amount: '75000.00',
        signature_key: validSig,
        transaction_status: 'settlement',
        payment_type: 'qris',
      });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data.outcome).toBe('CONFIRMED');
    expect(bookingConfirmCalls).toHaveLength(1);

    // 6. Duplicate webhook for same order_id -> 200 DUPLICATE_PAID_IGNORED (NO second booking call!)
    const dup = await request(app)
      .post('/payments/webhook')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderId,
        status_code: '200',
        gross_amount: '75000.00',
        signature_key: validSig,
        transaction_status: 'settlement',
        payment_type: 'qris',
      });
    expect(dup.status).toBe(200);
    expect(dup.body.data.outcome).toBe('DUPLICATE_PAID_IGNORED');
    expect(bookingConfirmCalls).toHaveLength(1);
  });

  it('flags NEEDS_MANUAL_REFUND on late settlement after booking EXPIRED and isolates it from owner revenue report', async () => {
    const bookingId = randomUUID();
    const orderId = `${TEST_ORDER_PREFIX}-LATE`;

    await request(app)
      .post('/internal/payments')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderId,
        booking_id: bookingId,
        owner_id: OWNER_ID,
        field_id: FIELD_ID,
        user_id: USER_ID,
        amount: 90000,
      });

    bookingConfirmBehavior = () => {
      throw new AppError(409, 'ALREADY_EXPIRED', 'Booking already expired');
    };

    const sig = computeMidtransSignature({
      orderId,
      statusCode: '200',
      grossAmount: '90000.00',
      serverKey: TEST_SERVER_KEY,
    });

    const lateRes = await request(app)
      .post('/payments/webhook')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderId,
        status_code: '200',
        gross_amount: '90000.00',
        signature_key: sig,
        transaction_status: 'settlement',
      });
    expect(lateRes.status).toBe(200);
    expect(lateRes.body.data.status).toBe('NEEDS_MANUAL_REFUND');

    // Check owner report: ONLY the 75000 PAID counts as total_dp_diterima; 90000 sits in manual refund bucket!
    const todayWib = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
    const reportRes = await request(app)
      .get(`/internal/payments/report?owner_id=${OWNER_ID}&dari=${todayWib}&sampai=${todayWib}`)
      .set('X-Service-Token', SERVICE_TOKEN);
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.data.total_dp_diterima).toBe(75000);
    expect(reportRes.body.data.jumlah_transaksi_paid).toBe(1);
    expect(reportRes.body.data.jumlah_perlu_refund_manual).toBe(1);
    expect(reportRes.body.data.total_perlu_refund_manual).toBe(90000);
  });

  it('reconciles Midtrans 404, pending -> expire, and delayed settlement accurately', async () => {
    // Case A: Midtrans 404 (customer never picked payment method)
    const order404 = `${TEST_ORDER_PREFIX}-404`;
    await request(app)
      .post('/internal/payments')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: order404,
        booking_id: randomUUID(),
        owner_id: OWNER_ID,
        field_id: FIELD_ID,
        user_id: USER_ID,
        amount: 50000,
      });

    midtransStatusBehavior = () => ({ notFound: true, status_code: '404', transaction_status: null });
    const res404 = await request(app)
      .post(`/internal/payments/${order404}/reconcile-expire`)
      .set('X-Service-Token', SERVICE_TOKEN);
    expect(res404.status).toBe(200);
    expect(res404.body.data).toMatchObject({ outcome: 'EXPIRED', reason: 'MIDTRANS_404_UNSELECTED' });

    // Case B: Midtrans pending -> must call Midtrans /expire
    const orderPending = `${TEST_ORDER_PREFIX}-PEND`;
    await request(app)
      .post('/internal/payments')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderPending,
        booking_id: randomUUID(),
        owner_id: OWNER_ID,
        field_id: FIELD_ID,
        user_id: USER_ID,
        amount: 50000,
      });

    midtransExpireCalls = [];
    midtransStatusBehavior = () => ({ notFound: false, status_code: '201', transaction_status: 'pending' });
    const resPending = await request(app)
      .post(`/internal/payments/${orderPending}/reconcile-expire`)
      .set('X-Service-Token', SERVICE_TOKEN);
    expect(resPending.status).toBe(200);
    expect(resPending.body.data).toMatchObject({ outcome: 'EXPIRED', reason: 'MIDTRANS_EXPIRED_BY_CRON' });
    expect(midtransExpireCalls).toContain(orderPending);

    // Case C: Delayed settlement -> MUST NOT expire, returns PAID!
    const orderSettled = `${TEST_ORDER_PREFIX}-SETTLED`;
    await request(app)
      .post('/internal/payments')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderSettled,
        booking_id: randomUUID(),
        owner_id: OWNER_ID,
        field_id: FIELD_ID,
        user_id: USER_ID,
        amount: 50000,
      });

    midtransStatusBehavior = () => ({ notFound: false, status_code: '200', transaction_status: 'settlement' });
    const resSettled = await request(app)
      .post(`/internal/payments/${orderSettled}/reconcile-expire`)
      .set('X-Service-Token', SERVICE_TOKEN);
    expect(resSettled.status).toBe(200);
    expect(resSettled.body.data).toMatchObject({ outcome: 'PAID', reason: 'MIDTRANS_DELAYED_SETTLEMENT' });
  });

  it('rejects fractional gross_amount, ignores capture+challenge, prevents PAID->EXPIRED downgrade, and survives 412 settle-during-expire race', async () => {
    const orderRace = `${TEST_ORDER_PREFIX}-RACE412`;
    const bookingRaceId = randomUUID();
    await request(app)
      .post('/internal/payments')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderRace,
        booking_id: bookingRaceId,
        owner_id: OWNER_ID,
        field_id: FIELD_ID,
        user_id: USER_ID,
        amount: 75000,
      });

    // 1. Fractional cents "75000.49" MUST be rejected as AMOUNT_MISMATCH
    const fracSig = computeMidtransSignature({
      orderId: orderRace,
      statusCode: '200',
      grossAmount: '75000.49',
      serverKey: TEST_SERVER_KEY,
    });
    const fracRes = await request(app)
      .post('/payments/webhook')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderRace,
        status_code: '200',
        gross_amount: '75000.49',
        signature_key: fracSig,
        transaction_status: 'settlement',
      });
    expect(fracRes.status).toBe(400);
    expect(fracRes.body.error.code).toBe('AMOUNT_MISMATCH');

    // 2. capture + fraud_status=challenge MUST stay PENDING (not confirm!)
    bookingConfirmCalls = [];
    const challengeSig = computeMidtransSignature({
      orderId: orderRace,
      statusCode: '200',
      grossAmount: '75000.00',
      serverKey: TEST_SERVER_KEY,
    });
    const challengeRes = await request(app)
      .post('/payments/webhook')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderRace,
        status_code: '200',
        gross_amount: '75000.00',
        signature_key: challengeSig,
        transaction_status: 'capture',
        fraud_status: 'challenge',
      });
    expect(challengeRes.status).toBe(200);
    expect(challengeRes.body.data.outcome).toBe('PENDING_RECORDED');
    expect(bookingConfirmCalls).toHaveLength(0);

    // 3. Midtrans 412 race: first status check returns pending, /expire returns 412, re-check returns settlement -> MUST resolve to PAID!
    let statusCallCount = 0;
    midtransStatusBehavior = () => {
      statusCallCount += 1;
      if (statusCallCount === 1) {
        return { notFound: false, status_code: '201', transaction_status: 'pending' };
      }
      return { notFound: false, status_code: '200', transaction_status: 'settlement', payment_type: 'qris' };
    };
    midtransExpireBehavior = () => ({ expired: false, conflict412: true, status_code: '412' });

    const res412 = await request(app)
      .post(`/internal/payments/${orderRace}/reconcile-expire`)
      .set('X-Service-Token', SERVICE_TOKEN);
    expect(res412.status).toBe(200);
    expect(res412.body.data).toMatchObject({ outcome: 'PAID', reason: 'MIDTRANS_SETTLED_DURING_EXPIRE' });

    // 4. Subsequent expire webhook MUST NOT downgrade PAID back to EXPIRED
    const expSig = computeMidtransSignature({
      orderId: orderRace,
      statusCode: '202',
      grossAmount: '75000.00',
      serverKey: TEST_SERVER_KEY,
    });
    const lateExpire = await request(app)
      .post('/payments/webhook')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        order_id: orderRace,
        status_code: '202',
        gross_amount: '75000.00',
        signature_key: expSig,
        transaction_status: 'expire',
      });
    expect(lateExpire.status).toBe(200);
    expect(lateExpire.body.data.outcome).toBe('EXPIRE_IGNORED_ALREADY_PAID');

    // Reset mock behavior
    midtransExpireBehavior = () => ({ expired: true, conflict412: false, status_code: '407' });
  });
});

