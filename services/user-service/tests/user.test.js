import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import request from 'supertest';
import { createDbPool, loadRootEnv } from '@booking-sport/shared';
import { createApp } from '../src/app.js';

loadRootEnv();

const SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN || 'test-internal-service-token-123456';
const TEST_PREFIX = `test_user_${Date.now()}`;

describe('user-service integration (user_db)', () => {
  let pool;
  let adminPool;
  let app;

  beforeAll(() => {
    pool = createDbPool({ connectionString: process.env.USER_DB_URL });
    adminPool = new pg.Pool({
      connectionString: `${process.env.POSTGRES_ADMIN_BASE_URL}/user_db`,
    });
    app = createApp({ pool, serviceToken: SERVICE_TOKEN });
  });

  afterAll(async () => {
    await adminPool.query('DELETE FROM users WHERE email LIKE $1', [`${TEST_PREFIX}%`]);
    await pool.end();
    await adminPool.end();
  });

  it('registers user with bcrypt hash, hides password_hash, and rejects duplicate email', async () => {
    const email = `${TEST_PREFIX}_cust@example.com`;
    const res = await request(app)
      .post('/users')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        nama: 'Budi Santoso',
        email: email.toUpperCase(),
        password: 'Password123!',
        role: 'customer',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.email).toBe(email);
    expect(res.body.data.role).toBe('customer');
    expect(res.body.data.password_hash).toBeUndefined();

    const dup = await request(app)
      .post('/users')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        nama: 'Budi Lain',
        email,
        password: 'Password123!',
      });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_ALREADY_REGISTERED');

    const me = await request(app)
      .get('/users/me')
      .set('X-Service-Token', SERVICE_TOKEN)
      .set('x-user-id', res.body.data.id)
      .set('x-user-role', 'customer');
    expect(me.status).toBe(200);
    expect(me.body.data.id).toBe(res.body.data.id);
    expect(me.body.data.password_hash).toBeUndefined();
  });

  it('returns identical anti-enumeration error for unknown email vs wrong password', async () => {
    const email = `${TEST_PREFIX}_verify@example.com`;
    await request(app)
      .post('/users')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        nama: 'Siti Aminah',
        email,
        password: 'CorrectPassword123!',
        role: 'owner',
      });

    const wrongPass = await request(app)
      .post('/internal/users/verify-credentials')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({ email, password: 'WrongPassword!' });

    const unknownEmail = await request(app)
      .post('/internal/users/verify-credentials')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({ email: `${TEST_PREFIX}_nonexistent@example.com`, password: 'WrongPassword!' });

    expect(wrongPass.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPass.body.error.code).toBe(unknownEmail.body.error.code);
    expect(wrongPass.body.error.message).toBe(unknownEmail.body.error.message);

    const ok = await request(app)
      .post('/internal/users/verify-credentials')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({ email, password: 'CorrectPassword123!' });

    expect(ok.status).toBe(200);
    expect(ok.body.data.role).toBe('owner');
    expect(ok.body.data.password_hash).toBeUndefined();
  });

  it('blocks direct requests missing X-Service-Token', async () => {
    const res = await request(app).get('/users/me');
    expect(res.status).toBe(401);
  });

  it('rejects role escalation (admin) and passwords exceeding 72 UTF-8 bytes', async () => {
    const adminAttempt = await request(app)
      .post('/users')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        nama: 'Hacker',
        email: `${TEST_PREFIX}_admin@example.com`,
        password: 'ValidPassword123!',
        role: 'admin',
      });
    expect(adminAttempt.status).toBe(400);

    // 20 4-byte emoji = 80 UTF-8 bytes (<= 72 chars in JS string, > 72 bytes in bcrypt)
    const emojiPass = '🔒'.repeat(20);
    const overBytes = await request(app)
      .post('/users')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        nama: 'Emoji User',
        email: `${TEST_PREFIX}_emoji@example.com`,
        password: emojiPass,
      });
    expect(overBytes.status).toBe(400);
  });
});

