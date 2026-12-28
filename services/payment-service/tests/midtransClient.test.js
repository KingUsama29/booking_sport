import { describe, expect, it } from 'vitest';
import { createMidtransClient } from '../src/services/midtransClient.js';

const TEST_KEY = 'SB-Mid-server-UNIT-KEY-12345';
const EXPECTED_AUTH = `Basic ${Buffer.from(`${TEST_KEY}:`).toString('base64')}`;

describe('midtransClient unit tests', () => {
  it('fails closed when MIDTRANS_SERVER_KEY is empty', () => {
    expect(() => createMidtransClient({ serverKey: '' })).toThrow(/MIDTRANS_SERVER_KEY/i);
  });

  it('sends Basic Auth header and 15-minute expiry & page_expiry payload on createSnapTransaction', async () => {
    let capturedUrl;
    let capturedInit;
    const mockFetch = async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return {
        status: 201,
        ok: true,
        text: async () =>
          JSON.stringify({
            token: 'snap-token-abc',
            redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-token-abc',
          }),
      };
    };

    const client = createMidtransClient({ serverKey: TEST_KEY, fetchImpl: mockFetch });
    const res = await client.createSnapTransaction({
      orderId: 'BOOK-20270110-0001',
      grossAmount: 75000,
      expiryMinutes: 15,
      customerName: 'Budi',
      customerEmail: 'budi@example.com',
      itemName: 'DP 50% Futsal 1',
    });

    expect(res.token).toBe('snap-token-abc');
    expect(capturedUrl).toBe('https://app.sandbox.midtrans.com/snap/v1/transactions');
    expect(capturedInit.headers.Authorization).toBe(EXPECTED_AUTH);

    const body = JSON.parse(capturedInit.body);
    expect(body.transaction_details).toEqual({
      order_id: 'BOOK-20270110-0001',
      gross_amount: 75000,
    });
    expect(body.expiry).toEqual({ unit: 'minutes', duration: 15 });
    expect(body.page_expiry).toEqual({ unit: 'minutes', duration: 15 });
  });

  it('handles Midtrans HTTP 200 with JSON status_code 404, 412 conflict on expire, 500 -> 503, and timeout -> 504', async () => {
    // Midtrans often returns HTTP 200 with body {"status_code":"404"} when unselected
    const client404 = createMidtransClient({
      serverKey: TEST_KEY,
      fetchImpl: async () => ({
        status: 200,
        ok: true,
        text: async () => JSON.stringify({ status_code: '404', status_message: "Transaction doesn't exist." }),
      }),
    });
    const st404 = await client404.getTransactionStatus('BOOK-404');
    expect(st404.notFound).toBe(true);

    // 412 on /expire MUST signal conflict412 instead of blindly assuming expired
    const client412 = createMidtransClient({
      serverKey: TEST_KEY,
      fetchImpl: async () => ({
        status: 412,
        ok: false,
        text: async () => JSON.stringify({ status_code: '412', status_message: 'Cannot modify status' }),
      }),
    });
    const exp412 = await client412.expireTransaction('BOOK-412');
    expect(exp412).toEqual({ expired: false, conflict412: true, status_code: '412' });

    // 500 on /status -> 503 SERVICE_UNAVAILABLE
    const client500 = createMidtransClient({
      serverKey: TEST_KEY,
      fetchImpl: async () => ({
        status: 500,
        ok: false,
        text: async () => JSON.stringify({ status_code: '500' }),
      }),
    });
    await expect(client500.getTransactionStatus('BOOK-500')).rejects.toMatchObject({
      statusCode: 503,
      code: 'MIDTRANS_STATUS_UNAVAILABLE',
    });

    // Timeout -> 504 MIDTRANS_TIMEOUT
    const clientTimeout = createMidtransClient({
      serverKey: TEST_KEY,
      fetchImpl: async () => {
        const err = new Error('aborted');
        err.name = 'TimeoutError';
        throw err;
      },
    });
    await expect(clientTimeout.getTransactionStatus('BOOK-TO')).rejects.toMatchObject({
      statusCode: 504,
      code: 'MIDTRANS_TIMEOUT',
    });
  });
});

