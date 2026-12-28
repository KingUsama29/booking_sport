import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

const SERVICE_TOKEN = 'test-internal-service-token-123456';
const app = createApp({ serviceToken: SERVICE_TOKEN });

const sampleTariff = {
  harga_reguler: 100000,
  harga_peak: 150000,
  peak_start: '18:00',
  peak_end: '22:00',
};

describe('pricing-service', () => {
  it('blocks calls without a valid X-Service-Token', async () => {
    const res = await request(app).post('/pricing/calculate').send({});
    expect(res.status).toBe(401);
  });

  it('calculates pure regular hours and exact 50% DP', async () => {
    const res = await request(app)
      .post('/pricing/calculate')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        tanggal: '2027-01-10',
        jam_mulai: '10:00',
        durasi_jam: 2,
        tariff: sampleTariff,
      });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      jam_mulai: '10:00',
      jam_selesai: '12:00',
      durasi_jam: 2,
      total_amount: 200000,
      dp_amount: 100000,
      sisa_bayar_lokasi: 100000,
    });
    expect(res.body.data.breakdown).toEqual([
      { jam: '10:00-11:00', tipe: 'reguler', harga: 100000 },
      { jam: '11:00-12:00', tipe: 'reguler', harga: 100000 },
    ]);
  });

  it('calculates pure peak hours accurately', async () => {
    const res = await request(app)
      .post('/pricing/calculate')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        tanggal: '2027-01-10',
        jam_mulai: '19:00',
        durasi_jam: 1,
        tariff: sampleTariff,
      });

    expect(res.status).toBe(200);
    expect(res.body.data.total_amount).toBe(150000);
    expect(res.body.data.dp_amount).toBe(75000);
  });

  it('calculates mixed regular -> peak boundary crossing accurately', async () => {
    const res = await request(app)
      .post('/pricing/calculate')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        tanggal: '2027-01-10',
        jam_mulai: '17:00',
        durasi_jam: 2,
        tariff: sampleTariff,
      });

    expect(res.status).toBe(200);
    expect(res.body.data.total_amount).toBe(250000);
    expect(res.body.data.dp_amount).toBe(125000);
    expect(res.body.data.breakdown).toEqual([
      { jam: '17:00-18:00', tipe: 'reguler', harga: 100000 },
      { jam: '18:00-19:00', tipe: 'peak', harga: 150000 },
    ]);
  });

  it('rejects non-hourly start time, duration < 1, or crossing midnight', async () => {
    const badMinute = await request(app)
      .post('/pricing/calculate')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        tanggal: '2027-01-10',
        jam_mulai: '17:30',
        durasi_jam: 1,
        tariff: sampleTariff,
      });
    expect(badMinute.status).toBe(400);

    const zeroDur = await request(app)
      .post('/pricing/calculate')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        tanggal: '2027-01-10',
        jam_mulai: '17:00',
        durasi_jam: 0,
        tariff: sampleTariff,
      });
    expect(zeroDur.status).toBe(400);

    const crossMidnight = await request(app)
      .post('/pricing/calculate')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        tanggal: '2027-01-10',
        jam_mulai: '23:00',
        durasi_jam: 2,
        tariff: sampleTariff,
      });
    expect(crossMidnight.status).toBe(400);
  });

  it('computes multiple slots in a single batch call (anti N+1)', async () => {
    const res = await request(app)
      .post('/pricing/calculate-batch')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        items: [
          { key: 'f1:17:00', tanggal: '2027-01-10', jam_mulai: '17:00', durasi_jam: 1, tariff: sampleTariff },
          { key: 'f1:18:00', tanggal: '2027-01-10', jam_mulai: '18:00', durasi_jam: 1, tariff: sampleTariff },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.data.results['f1:17:00'].total_amount).toBe(100000);
    expect(res.body.data.results['f1:18:00'].total_amount).toBe(150000);
    expect(res.body.data.results['f1:18:00'].dp_amount).toBe(75000);
  });

  it('rejects duplicate batch keys and impossible leap-year dates', async () => {
    const dupKey = await request(app)
      .post('/pricing/calculate-batch')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        items: [
          { key: 'dup', tanggal: '2027-01-10', jam_mulai: '10:00', durasi_jam: 1, tariff: sampleTariff },
          { key: 'dup', tanggal: '2027-01-10', jam_mulai: '11:00', durasi_jam: 1, tariff: sampleTariff },
        ],
      });
    expect(dupKey.status).toBe(400);
    expect(dupKey.body.error.code).toBe('DUPLICATE_BATCH_KEY');

    const badLeap = await request(app)
      .post('/pricing/calculate')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        tanggal: '2027-02-29',
        jam_mulai: '10:00',
        durasi_jam: 1,
        tariff: sampleTariff,
      });
    expect(badLeap.status).toBe(400);
  });
});

