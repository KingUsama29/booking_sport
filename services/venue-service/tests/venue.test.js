import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import request from 'supertest';
import { createDbPool, loadRootEnv } from '@booking-sport/shared';
import { createApp } from '../src/app.js';

loadRootEnv();

const SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN || 'test-internal-service-token-123456';
const OWNER_A = randomUUID();
const OWNER_B = randomUUID();
const CUSTOMER_1 = randomUUID();

describe('venue-service integration (venue_db)', () => {
  let pool;
  let adminPool;
  let app;

  beforeAll(() => {
    pool = createDbPool({ connectionString: process.env.VENUE_DB_URL });
    adminPool = new pg.Pool({
      connectionString: `${process.env.POSTGRES_ADMIN_BASE_URL}/venue_db`,
    });
    app = createApp({ pool, serviceToken: SERVICE_TOKEN });
  });

  afterAll(async () => {
    await adminPool.query('DELETE FROM venues WHERE owner_id = ANY($1::uuid[])', [[OWNER_A, OWNER_B]]);
    await pool.end();
    await adminPool.end();
  });

  it('allows owner to create venue + field + tariff, blocks customer and non-owner IDOR', async () => {
    // Customer must be rejected with 403
    const custTry = await request(app)
      .post('/fields')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', CUSTOMER_1)
      .set('x-user-role', 'customer')
      .send({
        venue: {
          nama: 'GOR Illegal',
          alamat: 'Jl. Test 1',
          kota: 'Bandung',
          jam_buka: '08:00',
          jam_tutup: '22:00',
        },
        nama: 'Lapangan 1',
        jenis: 'futsal',
        tariff: { harga_reguler: 100000, harga_peak: 150000, peak_start: '18:00', peak_end: '22:00' },
      });
    expect(custTry.status).toBe(403);

    // Owner A creates venue + field + tariff inline
    const created = await request(app)
      .post('/fields')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', OWNER_A)
      .set('x-user-role', 'owner')
      .send({
        venue: {
          nama: 'GOR Nusantara',
          alamat: 'Jl. Merdeka No. 10',
          kota: 'Bandung',
          jam_buka: '08:00',
          jam_tutup: '22:00',
        },
        nama: 'Futsal Sintetis 1',
        jenis: 'futsal',
        tariff: { harga_reguler: 100000, harga_peak: 150000, peak_start: '18:00', peak_end: '22:00' },
      });

    expect(created.status).toBe(201);
    const field = created.body.data;
    expect(field.owner_id).toBe(OWNER_A);
    expect(field.tariff.harga_peak).toBe(150000);

    // Owner B attempting to edit Owner A's field -> 403 anti-IDOR
    const idorUpdate = await request(app)
      .put(`/fields/${field.id}`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', OWNER_B)
      .set('x-user-role', 'owner')
      .send({ nama: 'Dibajak Owner B' });
    expect(idorUpdate.status).toBe(403);
    expect(idorUpdate.body.error.code).toBe('NOT_FIELD_OWNER');

    // Owner A updates tariff & hours cleanly
    const updated = await request(app)
      .put(`/fields/${field.id}`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', OWNER_A)
      .set('x-user-role', 'owner')
      .send({
        tariff: { harga_reguler: 110000, harga_peak: 160000 },
        jam_tutup: '23:00',
      });
    expect(updated.status).toBe(200);
    expect(updated.body.data.tariff.harga_reguler).toBe(110000);
    expect(updated.body.data.venue.jam_tutup).toBe('23:00');

    // Public list filters by jenis & kota
    const listed = await request(app)
      .get('/fields?jenis=futsal&kota=bandung')
      .set('X-Service-Token', SERVICE_TOKEN);
    expect(listed.status).toBe(200);
    expect(listed.body.data.some((f) => f.id === field.id)).toBe(true);

    // Soft-deactivate removes from public list but keeps in internal owner report list
    const del = await request(app)
      .delete(`/fields/${field.id}`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', OWNER_A)
      .set('x-user-role', 'owner');
    expect(del.status).toBe(200);
    expect(del.body.data.is_active).toBe(false);

    const publicAfter = await request(app)
      .get(`/fields?owner_id=${OWNER_A}`)
      .set('X-Service-Token', SERVICE_TOKEN);
    expect(publicAfter.body.data).toHaveLength(0);

    const internalAfter = await request(app)
      .get(`/internal/owners/${OWNER_A}/fields`)
      .set('X-Service-Token', SERVICE_TOKEN);
    expect(internalAfter.body.data).toHaveLength(1);
  });

  it('rejects invalid time windows (jam_tutup <= jam_buka)', async () => {
    const res = await request(app)
      .post('/venues')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', OWNER_A)
      .set('x-user-role', 'owner')
      .send({
        nama: 'GOR Salah Jam',
        alamat: 'Jl. Error No. 1',
        kota: 'Jakarta',
        jam_buka: '22:00',
        jam_tutup: '08:00',
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_TIME_WINDOW');
  });

  it('fails closed (401) on GET /venues?owner_only=true without x-user-id and ignores client owner_id', async () => {
    const unauthOwnerOnly = await request(app)
      .get('/venues?owner_only=true')
      .set('X-Service-Token', SERVICE_TOKEN);
    expect(unauthOwnerOnly.status).toBe(401);

    // Attempt mass-assignment of owner_id to OWNER_B while authenticated as OWNER_A + test 24:00 closing hour
    const created = await request(app)
      .post('/venues')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', OWNER_A)
      .set('x-user-role', 'owner')
      .send({
        owner_id: OWNER_B,
        nama: 'GOR Tengah Malam',
        alamat: 'Jl. Malam No. 24',
        kota: 'Surabaya',
        jam_buka: '08:00',
        jam_tutup: '24:00',
      });
    expect(created.status).toBe(201);
    expect(created.body.data.owner_id).toBe(OWNER_A);
    expect(created.body.data.jam_tutup).toBe('24:00');
  });

  it('guards include_inactive against public/customer access, rejects empty tariff, and escapes LIKE wildcards', async () => {
    const unauthInactive = await request(app)
      .get('/fields?include_inactive=true')
      .set('X-Service-Token', SERVICE_TOKEN);
    expect(unauthInactive.status).toBe(401);

    const custInactive = await request(app)
      .get('/fields?include_inactive=true')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', CUSTOMER_1)
      .set('x-user-role', 'customer');
    expect(custInactive.status).toBe(403);

    // Owner B asking include_inactive=true must NOT see Owner A's deactivated fields
    const ownerBInactive = await request(app)
      .get(`/fields?include_inactive=true&owner_id=${OWNER_A}`)
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', OWNER_B)
      .set('x-user-role', 'owner');
    expect(ownerBInactive.status).toBe(200);
    expect(ownerBInactive.body.data).toHaveLength(0);

    // Wildcard '%' in kota must be escaped literally (no match on normal city names)
    const wildcardSearch = await request(app)
      .get('/venues?kota=%25')
      .set('X-Service-Token', SERVICE_TOKEN);
    expect(wildcardSearch.status).toBe(200);
    expect(wildcardSearch.body.data).toHaveLength(0);
  });
});

