import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import request from 'supertest';
import { createDbPool, createServiceClient, loadRootEnv, readKeyFile } from '@booking-sport/shared';
import { createApp as createUserApp } from '../../user-service/src/app.js';
import { createApp as createAuthApp } from '../src/app.js';

loadRootEnv();

const SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN || 'test-internal-service-token-123456';
const TEST_PREFIX = `test_auth_${Date.now()}`;

describe('auth-service <-> user-service RS256 integration', () => {
  let userPool;
  let adminPool;
  let userServer;
  let authApp;
  let jwtPublicKey;

  beforeAll(async () => {
    const jwtPrivateKey = readKeyFile(process.env.JWT_PRIVATE_KEY_PATH, 'JWT private key');
    jwtPublicKey = readKeyFile(process.env.JWT_PUBLIC_KEY_PATH, 'JWT public key');

    userPool = createDbPool({ connectionString: process.env.USER_DB_URL });
    adminPool = new pg.Pool({
      connectionString: `${process.env.POSTGRES_ADMIN_BASE_URL}/user_db`,
    });

    const userApp = createUserApp({ pool: userPool, serviceToken: SERVICE_TOKEN });
    const baseUrl = await new Promise((resolve) => {
      userServer = userApp.listen(0, '127.0.0.1', () => {
        const { port } = userServer.address();
        resolve(`http://127.0.0.1:${port}`);
      });
    });

    const userClient = createServiceClient({
      baseUrl,
      serviceToken: SERVICE_TOKEN,
      timeoutMs: 3000,
    });

    authApp = createAuthApp({
      userClient,
      jwtPrivateKey,
      jwtIssuer: process.env.JWT_ISSUER || 'booking-sport-auth',
      jwtAudience: process.env.JWT_AUDIENCE || 'booking-sport-api',
      jwtExpiresIn: '1h',
      serviceToken: SERVICE_TOKEN,
    });

    // Seed 1 user via user-service
    await userClient.post('/users', {
      nama: 'Pemilik Lapangan',
      email: `${TEST_PREFIX}_owner@example.com`,
      password: 'OwnerPassword123!',
      role: 'owner',
    });
  });

  afterAll(async () => {
    if (userServer) {
      await new Promise((resolve) => userServer.close(resolve));
    }
    await adminPool.query('DELETE FROM users WHERE email LIKE $1', [`${TEST_PREFIX}%`]);
    await userPool.end();
    await adminPool.end();
  });

  it('issues RS256 JWT verifiable with public key only and blocks HS256 confusion', async () => {
    const res = await request(authApp)
      .post('/auth/login')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        email: `${TEST_PREFIX}_owner@example.com`,
        password: 'OwnerPassword123!',
      });

    expect(res.status).toBe(200);
    const token = res.body.data.access_token;
    expect(typeof token).toBe('string');

    const decoded = jwt.verify(token, jwtPublicKey, {
      algorithms: ['RS256'],
      issuer: process.env.JWT_ISSUER || 'booking-sport-auth',
      audience: process.env.JWT_AUDIENCE || 'booking-sport-api',
    });

    expect(decoded.role).toBe('owner');
    expect(decoded.email).toBe(`${TEST_PREFIX}_owner@example.com`);
    expect(decoded.sub).toBe(res.body.data.user.id);

    // Ensure HS256 verification fails
    expect(() => jwt.verify(token, jwtPublicKey, { algorithms: ['HS256'] })).toThrow();
  });

  it('returns identical 401 message for invalid email and invalid password', async () => {
    const badEmail = await request(authApp)
      .post('/auth/login')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({ email: `${TEST_PREFIX}_ghost@example.com`, password: 'OwnerPassword123!' });

    const badPass = await request(authApp)
      .post('/auth/login')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({ email: `${TEST_PREFIX}_owner@example.com`, password: 'WrongPassword!' });

    expect(badEmail.status).toBe(401);
    expect(badPass.status).toBe(401);
    expect(badEmail.body.error.code).toBe(badPass.body.error.code);
    expect(badEmail.body.error.message).toBe(badPass.body.error.message);
  });
});

