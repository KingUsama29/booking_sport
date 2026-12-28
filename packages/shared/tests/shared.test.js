import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import {
  AppError,
  buildSlotRange,
  constantTimeEqual,
  createErrorHandler,
  createHealthRouter,
  createLogger,
  createRequestIdMiddleware,
  createServiceClient,
  getWibParts,
  isValidDateString,
  mapPostgresError,
  notFoundHandler,
  parseTimeToMinutes,
  requireGatewayUser,
  requireServiceToken,
  validateRequest,
} from '../src/index.js';

describe('@booking-sport/shared errors & pg mapper', () => {
  it('maps PostgreSQL 23P01 exclusion violation to 409 SLOT_CONFLICT', () => {
    const mapped = mapPostgresError({ code: '23P01' });
    expect(mapped).toBeInstanceOf(AppError);
    expect(mapped.statusCode).toBe(409);
    expect(mapped.code).toBe('SLOT_CONFLICT');
  });

  it('maps 23505 duplicate and 22P02 invalid input cleanly', () => {
    expect(mapPostgresError({ code: '23505' }).statusCode).toBe(409);
    expect(mapPostgresError({ code: '22P02' }).statusCode).toBe(400);
    expect(mapPostgresError({ code: 'UNKNOWN' })).toBeNull();
  });
});

describe('@booking-sport/shared security middlewares', () => {
  const logger = createLogger('test-service');

  it('compares tokens in constant time and rejects mismatched lengths', () => {
    expect(constantTimeEqual('abc123', 'abc123')).toBe(true);
    expect(constantTimeEqual('abc123', 'abc124')).toBe(false);
    expect(constantTimeEqual('short', 'much-longer')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(false);
  });

  it('fails closed (500) when expected internal service token is unset', async () => {
    const app = express();
    app.use(createRequestIdMiddleware(logger));
    app.get('/internal', requireServiceToken(''), (_req, res) => res.json({ ok: true }));
    app.use(createErrorHandler(logger));

    const res = await request(app).get('/internal').set('X-Service-Token', 'anything');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('SERVER_MISCONFIGURED');
  });

  it('blocks missing/wrong X-Service-Token and allows valid token', async () => {
    const app = express();
    app.use(createRequestIdMiddleware(logger));
    app.get('/internal', requireServiceToken('super-secret-token'), (_req, res) =>
      res.json({ ok: true })
    );
    app.use(createErrorHandler(logger));

    const resMissing = await request(app).get('/internal');
    expect(resMissing.status).toBe(401);

    const resWrong = await request(app).get('/internal').set('X-Service-Token', 'wrong-token');
    expect(resWrong.status).toBe(401);

    const resOk = await request(app)
      .get('/internal')
      .set('X-Service-Token', 'super-secret-token');
    expect(resOk.status).toBe(200);
    expect(resOk.headers['x-request-id']).toBeTruthy();
  });

  it('enforces gateway user context & RBAC role allowlist', async () => {
    const app = express();
    app.use(createRequestIdMiddleware(logger));
    app.get('/owner-only', requireGatewayUser(['owner']), (req, res) => res.json({ user: req.user }));
    app.use(createErrorHandler(logger));

    const resNoUser = await request(app).get('/owner-only');
    expect(resNoUser.status).toBe(401);

    const resCustomer = await request(app)
      .get('/owner-only')
      .set('x-user-id', 'u-1')
      .set('x-user-role', 'customer');
    expect(resCustomer.status).toBe(403);

    const resOwner = await request(app)
      .get('/owner-only')
      .set('x-user-id', 'u-2')
      .set('x-user-role', 'owner');
    expect(resOwner.status).toBe(200);
    expect(resOwner.body.user).toMatchObject({ id: 'u-2', role: 'owner' });
  });

  it('validates body with Zod and exposes /healthz and /readyz', async () => {
    const app = express();
    app.use(express.json());
    app.use(createRequestIdMiddleware(logger));
    app.use(
      createHealthRouter({
        serviceName: 'demo-svc',
        checkReady: async () => Promise.resolve(),
      })
    );
    app.post(
      '/items',
      validateRequest({ body: z.object({ nama: z.string().min(2) }) }),
      (req, res) => res.status(201).json(req.body)
    );
    app.use(notFoundHandler);
    app.use(createErrorHandler(logger));

    const health = await request(app).get('/healthz');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok', service: 'demo-svc' });

    const ready = await request(app).get('/readyz');
    expect(ready.status).toBe(200);

    const bad = await request(app).post('/items').send({ nama: 'a' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');

    const good = await request(app).post('/items').send({ nama: 'Lapangan A' });
    expect(good.status).toBe(201);
  });

  it('sanitizes unsafe X-Request-ID and maps oversized payload to 413 & malformed JSON to 400', async () => {
    const app = express();
    app.use(express.json({ limit: '1kb' }));
    app.use(createRequestIdMiddleware(logger));
    app.post('/echo', (req, res) => res.json({ requestId: req.requestId }));
    app.use(createErrorHandler(logger));

    const injected = await request(app)
      .post('/echo')
      .set('X-Request-ID', 'bad id with spaces; <script>')
      .send({ ok: true });
    expect(injected.status).toBe(200);
    expect(injected.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/i);

    const malformed = await request(app)
      .post('/echo')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_JSON');

    const tooLarge = await request(app)
      .post('/echo')
      .send({ junk: 'x'.repeat(2500) });
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('@booking-sport/shared HTTP service client', () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.get('/echo', (req, res) => {
      res.json({
        token: req.headers['x-service-token'],
        requestId: req.headers['x-request-id'],
      });
    });
    app.get('/slow', (_req, res) => {
      setTimeout(() => res.json({ slow: true }), 400);
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('propagates X-Service-Token and X-Request-ID headers', async () => {
    const client = createServiceClient({ baseUrl, serviceToken: 'svc-tok', timeoutMs: 1000 });
    const res = await client.get('/echo', { requestId: 'req-999' });
    expect(res.data).toEqual({ token: 'svc-tok', requestId: 'req-999' });
  });

  it('aborts with 504 UPSTREAM_TIMEOUT without leaking internal host/port', async () => {
    const client = createServiceClient({ baseUrl, serviceToken: 'svc-tok', timeoutMs: 60 });
    await expect(client.get('/slow')).rejects.toSatisfy((err) => {
      expect(err.statusCode).toBe(504);
      expect(err.code).toBe('UPSTREAM_TIMEOUT');
      expect(err.message).not.toContain('127.0.0.1');
      return true;
    });
  });
});

describe('@booking-sport/shared WIB timezone helpers', () => {
  it('validates real calendar dates and rejects impossible ones', () => {
    expect(isValidDateString('2027-01-10')).toBe(true);
    expect(isValidDateString('2027-02-30')).toBe(false);
    expect(isValidDateString('10-01-2027')).toBe(false);
  });

  it('builds half-open WIB tstzrange [start, end) accurately', () => {
    const slot = buildSlotRange('2027-01-10', 19, 2);
    expect(slot.startIso).toBe('2027-01-10T19:00:00+07:00');
    expect(slot.endIso).toBe('2027-01-10T21:00:00+07:00');
    expect(slot.pgRange).toBe('[2027-01-10T19:00:00+07:00,2027-01-10T21:00:00+07:00)');
    expect(getWibParts(slot.startDate)).toEqual({ dateStr: '2027-01-10', hour: 19, minute: 0 });
    expect(parseTimeToMinutes('18:00:00')).toBe(1080);
  });
});

