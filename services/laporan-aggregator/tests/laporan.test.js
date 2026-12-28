import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { AppError } from '@booking-sport/shared';
import { createApp } from '../src/app.js';

const SERVICE_TOKEN = 'test-internal-service-token-123456';
const OWNER_A = randomUUID();
const OWNER_B = randomUUID();
const FIELD_1 = randomUUID();

describe('laporan-aggregator', () => {
  it('blocks customer role (403) and ignores forged owner_id query param (uses verified JWT owner only)', async () => {
    const capturedOwnerQueries = [];

    const app = createApp({
      serviceToken: SERVICE_TOKEN,
      venueClient: {
        get: async (path) => {
          capturedOwnerQueries.push(path);
          return {
            status: 200,
            data: {
              data: [
                {
                  id: FIELD_1,
                  nama: 'Futsal Utama',
                  jenis: 'futsal',
                  is_active: true,
                  venue: { nama: 'GOR Nusantara' },
                },
              ],
            },
          };
        },
      },
      bookingClient: {
        get: async (path) => {
          capturedOwnerQueries.push(path);
          return {
            status: 200,
            data: {
              data: {
                total_reservasi: 5,
                total_confirmed: 4,
                total_pending: 0,
                total_expired: 1,
                total_jam_terpakai: 8,
                per_field: [
                  { field_id: FIELD_1, total_reservasi: 5, total_confirmed: 4, total_expired: 1, jam_terpakai: 8 },
                ],
              },
            },
          };
        },
      },
      paymentClient: {
        get: async (path) => {
          capturedOwnerQueries.push(path);
          return {
            status: 200,
            data: {
              data: {
                total_dp_diterima: 600000,
                jumlah_transaksi_paid: 4,
                jumlah_perlu_refund_manual: 1,
                total_perlu_refund_manual: 75000,
                per_field: [{ field_id: FIELD_1, total_dp_diterima: 600000, jumlah_transaksi_paid: 4 }],
              },
            },
          };
        },
      },
    });

    // Customer -> 403
    const custRes = await request(app)
      .get('/laporan?dari=2027-01-01&sampai=2027-01-31')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', randomUUID())
      .set('x-user-role', 'customer');
    expect(custRes.status).toBe(403);

    // Owner A tries to pass forged ?owner_id=OWNER_B -> MUST query OWNER_A only!
    const ownerRes = await request(app)
      .get(`/laporan?dari=2027-01-01&sampai=2027-01-31&owner_id=${OWNER_B}`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', OWNER_A)
      .set('x-user-role', 'owner');

    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.data.owner_id).toBe(OWNER_A);
    expect(ownerRes.body.data.ringkasan).toMatchObject({
      total_lapangan: 1,
      total_confirmed: 4,
      total_jam_terpakai: 8,
      total_dp_diterima: 600000,
      jumlah_perlu_refund_manual: 1,
    });
    expect(ownerRes.body.data.per_lapangan[0]).toMatchObject({
      field_id: FIELD_1,
      jam_terpakai: 8,
      total_dp_diterima: 600000,
    });

    // Every downstream call MUST contain OWNER_A and NEVER OWNER_B
    for (const q of capturedOwnerQueries) {
      expect(q).toContain(OWNER_A);
      expect(q).not.toContain(OWNER_B);
    }
  });

  it('degrades partially when payment-service fails instead of failing the entire report', async () => {
    const app = createApp({
      serviceToken: SERVICE_TOKEN,
      venueClient: { get: async () => ({ status: 200, data: { data: [] } }) },
      bookingClient: {
        get: async () => ({
          status: 200,
          data: {
            data: {
              total_reservasi: 2,
              total_confirmed: 2,
              total_pending: 0,
              total_expired: 0,
              total_jam_terpakai: 3,
              per_field: [],
            },
          },
        }),
      },
      paymentClient: {
        get: async () => {
          throw new AppError(503, 'SERVICE_UNAVAILABLE', 'payment down');
        },
      },
    });

    const res = await request(app)
      .get('/laporan?dari=2027-01-01&sampai=2027-01-31')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', OWNER_A)
      .set('x-user-role', 'owner');

    expect(res.status).toBe(200);
    expect(res.body.data.degraded.payment).toBe(true);
    expect(res.body.data.degraded.booking).toBe(false);
    expect(res.body.data.ringkasan.total_jam_terpakai).toBe(3);
    expect(res.body.data.ringkasan.total_dp_diterima).toBeNull();
  });
});

