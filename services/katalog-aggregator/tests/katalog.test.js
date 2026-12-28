import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { AppError } from '@booking-sport/shared';
import { createApp } from '../src/app.js';

const SERVICE_TOKEN = 'test-internal-service-token-123456';
const FIELD_ID = randomUUID();

const sampleFields = [
  {
    id: FIELD_ID,
    nama: 'Futsal 1',
    jenis: 'futsal',
    venue: {
      id: randomUUID(),
      nama: 'GOR Bintang',
      alamat: 'Jl. Merdeka 1',
      kota: 'Bandung',
      jam_buka: '17:00',
      jam_tutup: '21:00',
    },
    tariff: {
      harga_reguler: 100000,
      harga_peak: 150000,
      peak_start: '18:00',
      peak_end: '22:00',
    },
  },
];

describe('katalog-aggregator', () => {
  it('composes venue + occupied slots + SINGLE batched pricing call (anti N+1) with zero PII', async () => {
    let pricingCallCount = 0;

    const app = createApp({
      serviceToken: SERVICE_TOKEN,
      venueClient: {
        get: async () => ({ status: 200, data: { data: sampleFields } }),
      },
      bookingClient: {
        // 18:00-20:00 occupied; leaving 17:00-18:00 (reguler) and 20:00-21:00 (peak)
        get: async () => ({
          status: 200,
          data: {
            data: [{ field_id: FIELD_ID, start_hour: 18, end_hour: 20, jam_mulai: '18:00', jam_selesai: '20:00' }],
          },
        }),
      },
      pricingClient: {
        post: async (_path, body) => {
          pricingCallCount += 1;
          const results = {};
          for (const item of body.items) {
            const isPeak = Number(item.jam_mulai.slice(0, 2)) >= 18;
            const total = isPeak ? item.tariff.harga_peak : item.tariff.harga_reguler;
            results[item.key] = {
              total_amount: total,
              dp_amount: Math.ceil(total * 0.5),
              breakdown: [{ tipe: isPeak ? 'peak' : 'reguler', harga: total }],
            };
          }
          return { status: 200, data: { data: { results } } };
        },
      },
    });

    const res = await request(app)
      .get('/katalog?tanggal=2027-01-10&jenis=futsal')
      .set('X-Service-Token', SERVICE_TOKEN);

    expect(res.status).toBe(200);
    expect(pricingCallCount).toBe(1);
    expect(res.body.data.degraded).toEqual({ booking: false, pricing: false, warnings: [] });

    const slots = res.body.data.lapangan[0].slot_kosong;
    expect(slots).toEqual([
      { jam_mulai: '17:00', jam_selesai: '18:00', status: 'tersedia', harga: 100000, dp_50: 50000, tipe_tarif: 'reguler' },
      { jam_mulai: '20:00', jam_selesai: '21:00', status: 'tersedia', harga: 150000, dp_50: 75000, tipe_tarif: 'peak' },
    ]);
  });

  it('gracefully degrades when pricing-service fails: returns open slots without prices', async () => {
    const app = createApp({
      serviceToken: SERVICE_TOKEN,
      venueClient: { get: async () => ({ status: 200, data: { data: sampleFields } }) },
      bookingClient: { get: async () => ({ status: 200, data: { data: [] } }) },
      pricingClient: {
        post: async () => {
          throw new AppError(504, 'UPSTREAM_TIMEOUT', 'pricing timeout');
        },
      },
    });

    const res = await request(app)
      .get('/katalog?tanggal=2027-01-10')
      .set('X-Service-Token', SERVICE_TOKEN);

    expect(res.status).toBe(200);
    expect(res.body.data.degraded.pricing).toBe(true);
    expect(res.body.data.degraded.booking).toBe(false);
    expect(res.body.data.lapangan[0].slot_kosong).toHaveLength(4);
    for (const s of res.body.data.lapangan[0].slot_kosong) {
      expect(s.status).toBe('tersedia');
      expect(s.harga).toBeNull();
      expect(s.dp_50).toBeNull();
    }
  });

  it('gracefully degrades when booking-service fails: marks slots "belum bisa dicek" (NEVER tersedia)', async () => {
    const app = createApp({
      serviceToken: SERVICE_TOKEN,
      venueClient: { get: async () => ({ status: 200, data: { data: sampleFields } }) },
      bookingClient: {
        get: async () => {
          throw new AppError(503, 'SERVICE_UNAVAILABLE', 'booking down');
        },
      },
      pricingClient: {
        post: async (_path, body) => {
          const results = {};
          for (const item of body.items) {
            results[item.key] = { total_amount: 100000, dp_amount: 50000, breakdown: [{ tipe: 'reguler' }] };
          }
          return { status: 200, data: { data: { results } } };
        },
      },
    });

    const res = await request(app)
      .get('/katalog?tanggal=2027-01-10')
      .set('X-Service-Token', SERVICE_TOKEN);

    expect(res.status).toBe(200);
    expect(res.body.data.degraded.booking).toBe(true);
    for (const s of res.body.data.lapangan[0].slot_kosong) {
      expect(s.status).toBe('belum bisa dicek');
      expect(s.status).not.toBe('tersedia');
    }
  });
});

