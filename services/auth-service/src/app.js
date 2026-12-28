import express from 'express';
import {
  createErrorHandler,
  createHealthRouter,
  createLogger,
  createRequestIdMiddleware,
  notFoundHandler,
  requireServiceToken,
} from '@booking-sport/shared';
import { createAuthService } from './services/authService.js';
import { createAuthController } from './controllers/authController.js';
import { createAuthRouter } from './routes/authRoutes.js';

export function createApp({
  userClient,
  jwtPrivateKey,
  jwtIssuer,
  jwtAudience,
  jwtExpiresIn,
  serviceToken,
  logger = createLogger('auth-service'),
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50kb' }));
  app.use(createRequestIdMiddleware(logger));

  app.use(createHealthRouter({ serviceName: 'auth-service' }));
  app.use(requireServiceToken(serviceToken));

  const authService = createAuthService({
    userClient,
    jwtPrivateKey,
    jwtIssuer,
    jwtAudience,
    jwtExpiresIn,
  });
  const controller = createAuthController(authService);
  app.use(createAuthRouter(controller));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}

