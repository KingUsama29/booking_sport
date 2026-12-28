import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import {
  createErrorHandler,
  createHealthRouter,
  createLogger,
  createRequestIdMiddleware,
  forbidden,
  notFoundHandler,
} from '@booking-sport/shared';
import {
  createGatewayRateLimiter,
  createJwtVerifier,
  stripTrustedHeaders,
} from './middlewares/security.js';
import { createProxyForwarder } from './services/proxyForwarder.js';
import { createGatewayRouter } from './routes/gatewayRoutes.js';

export function createApp({
  services,
  jwtPublicKey,
  jwtIssuer = 'booking-sport-auth',
  jwtAudience = 'booking-sport-api',
  serviceToken,
  allowedOrigins = ['http://localhost:3000'],
  globalRateLimit = { windowMs: 60 * 1000, max: 120 },
  loginRateLimit = {
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Terlalu banyak percobaan login. Silakan coba lagi setelah 15 menit.',
  },
  logger = createLogger('api-gateway'),
}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        // Allow server-to-server, Postman, curl, and Midtrans webhooks (no Origin header)
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) return callback(null, true);
        return callback(forbidden('Origin tidak diizinkan oleh kebijakan CORS.', 'CORS_FORBIDDEN'));
      },
      credentials: false,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID'],
    })
  );

  app.use(createRequestIdMiddleware(logger));
  app.use(express.json({ limit: '100kb' }));

  app.use(createHealthRouter({ serviceName: 'api-gateway' }));

  app.use(createGatewayRateLimiter(globalRateLimit));
  app.use(stripTrustedHeaders);

  const jwtVerifier = createJwtVerifier({ jwtPublicKey, jwtIssuer, jwtAudience });
  const forwardTo = createProxyForwarder({ serviceToken });
  const loginLimiter = createGatewayRateLimiter(loginRateLimit);

  app.use(
    createGatewayRouter({
      services,
      forwardTo,
      jwtVerifier,
      loginLimiter,
    })
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}

