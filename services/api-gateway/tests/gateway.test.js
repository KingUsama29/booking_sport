import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { loadRootEnv, readKeyFile } from '@booking-sport/shared';
import { createApp } from '../src/app.js';

loadRootEnv();

const SERVICE_TOKEN = 'test-gateway-internal-token-123456';

describe('api-gateway security, RS256, RBAC, anti-spoofing, and rate limiting', () => {
  let jwtPrivateKey;
  let jwtPublicKey;
  let echoServer;
  let echoBaseUrl;
  let app;

  const signToken = (payload, opts = {}) =>
    jwt.sign(payload, jwtPrivateKey, {
      algorithm: 'RS256',
      issuer: 'booking-sport-auth',
      audience: 'booking-sport-api',
      expiresIn: '1h',
      ...opts,
    });

  beforeAll(async () => {
    jwtPrivateKey = readKeyFile(process.env.JWT_PRIVATE_KEY_PATH, 'JWT private key');
    jwtPublicKey = readKeyFile(process.env.JWT_PUBLIC_KEY_PATH, 'JWT public key');

    const echoApp = express();
    echoApp.use(express.json());
    echoApp.all('*', (req, res) => {
      res.status(200).json({
        method: req.method,
        url: req.originalUrl,
        receivedHeaders: {
          serviceToken: req.headers['x-service-token'] || null,
          userId: req.headers['x-user-id'] || null,
          userRole: req.headers['x-user-role'] || null,
          userEmail: req.headers['x-user-email'] || null,
          requestId: req.headers['x-request-id'] || null,
        },
        body: req.body,
      });
    });

    echoBaseUrl = await new Promise((resolve) => {
      echoServer = echoApp.listen(0, '127.0.0.1', () => {
        const { port } = echoServer.address();
        resolve(`http://127.0.0.1:${port}`);
      });
    });

    app = createApp({
      services: {
        auth: echoBaseUrl,
        user: echoBaseUrl,
        venue: echoBaseUrl,
        booking: echoBaseUrl,
        payment: echoBaseUrl,
        katalog: echoBaseUrl,
        laporan: echoBaseUrl,
      },
      jwtPublicKey,
      serviceToken: SERVICE_TOKEN,
      allowedOrigins: ['http://localhost:3000'],
      globalRateLimit: { windowMs: 60_000, max: 200 },
      loginRateLimit: { windowMs: 60_000, max: 3, message: 'Login dibatasi.' },
    });
  });

  afterAll(async () => {
    if (echoServer) {
      await new Promise((resolve) => echoServer.close(resolve));
    }
  });

  it('strips forged x-user-* and x-service-token headers on public routes and injects genuine service token', async () => {
    const res = await request(app)
      .get('/katalog?tanggal=2027-01-10')
      .set('x-user-id', 'forged-admin')
      .set('x-user-role', 'owner')
      .set('x-service-token', 'forged-token');

    expect(res.status).toBe(200);
    expect(res.body.receivedHeaders.userId).toBeNull();
    expect(res.body.receivedHeaders.userRole).toBeNull();
    expect(res.body.receivedHeaders.serviceToken).toBe(SERVICE_TOKEN);
    expect(res.body.receivedHeaders.requestId).toBeTruthy();
  });

  it('rejects missing, alg:none, HS256-confused, and expired JWT tokens (401)', async () => {
    const noTok = await request(app).get('/users/me');
    expect(noTok.status).toBe(401);

    // alg: none forged token
    const headerNone = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payloadNone = Buffer.from(
      JSON.stringify({ sub: randomUUID(), role: 'owner', iss: 'booking-sport-auth', aud: 'booking-sport-api' })
    ).toString('base64url');
    const noneRes = await request(app)
      .get('/users/me')
      .set('Authorization', `Bearer ${headerNone}.${payloadNone}.`);
    expect(noneRes.status).toBe(401);

    // HS256 algorithm confusion signed using the RSA public key as HMAC secret
    const hs256Token = jwt.sign(
      { role: 'owner' },
      jwtPublicKey,
      { algorithm: 'HS256', subject: randomUUID(), issuer: 'booking-sport-auth', audience: 'booking-sport-api' }
    );
    const hsRes = await request(app)
      .get('/users/me')
      .set('Authorization', `Bearer ${hs256Token}`);
    expect(hsRes.status).toBe(401);

    // Expired RS256 token
    const expiredToken = signToken({ role: 'customer' }, { subject: randomUUID(), expiresIn: '-10s' });
    const expRes = await request(app)
      .get('/users/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expRes.status).toBe(401);
    expect(expRes.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('enforces RBAC at gateway: blocks customer on owner routes (403) and forwards verified claims for owner', async () => {
    const customerId = randomUUID();
    const ownerId = randomUUID();
    const customerToken = signToken({ role: 'customer', email: 'c@example.com' }, { subject: customerId });
    const ownerToken = signToken({ role: 'owner', email: 'o@example.com' }, { subject: ownerId });

    // Customer trying owner-only endpoints -> 403
    const custField = await request(app)
      .post('/fields')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ nama: 'Illegal' });
    expect(custField.status).toBe(403);

    const custReport = await request(app)
      .get('/laporan?dari=2027-01-01&sampai=2027-01-31')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(custReport.status).toBe(403);

    // Owner accessing /laporan -> 200 with verified headers (ignoring forged client headers & handling Unicode names safely!)
    const unicodeOwnerToken = signToken(
      { role: 'owner', email: 'o@example.com', nama: 'Budi — Pemilik ★' },
      { subject: ownerId }
    );
    const ownerReport = await request(app)
      .get('/laporan?dari=2027-01-01&sampai=2027-01-31')
      .set('Authorization', `Bearer ${unicodeOwnerToken}`)
      .set('x-user-id', 'spoofed-id');
    expect(ownerReport.status).toBe(200);
    expect(ownerReport.body.receivedHeaders.userId).toBe(ownerId);
    expect(ownerReport.body.receivedHeaders.userRole).toBe('owner');
  });

  it('does NOT expose internal-only routes publicly (404), allows Midtrans webhook without JWT, enforces CORS and login rate limit (429)', async () => {
    const pricingDirect = await request(app).post('/pricing/calculate').send({});
    expect(pricingDirect.status).toBe(404);

    const notifDirect = await request(app).post('/notifications/email').send({});
    expect(notifDirect.status).toBe(404);

    const internalDirect = await request(app).post('/internal/users/verify-credentials').send({});
    expect(internalDirect.status).toBe(404);

    // Midtrans webhook works without JWT
    const wh = await request(app).post('/payments/webhook').send({ order_id: 'BOOK-1' });
    expect(wh.status).toBe(200);
    expect(wh.body.receivedHeaders.serviceToken).toBe(SERVICE_TOKEN);

    // Disallowed CORS origin -> 403
    const badCors = await request(app).get('/healthz').set('Origin', 'https://evil-attacker.example');
    expect(badCors.status).toBe(403);
    expect(badCors.body.error.code).toBe('CORS_FORBIDDEN');

    // Strict login rate limiter (max 3 -> 4th returns 429)
    await request(app).post('/auth/login').send({ email: 'a@b.c', password: 'x' });
    await request(app).post('/auth/login').send({ email: 'a@b.c', password: 'x' });
    await request(app).post('/auth/login').send({ email: 'a@b.c', password: 'x' });
    const limited = await request(app).post('/auth/login').send({ email: 'a@b.c', password: 'x' });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});
