import express from 'express';
import {
  createErrorHandler,
  createHealthRouter,
  createLogger,
  createRequestIdMiddleware,
  notFoundHandler,
  requireServiceToken,
} from '@booking-sport/shared';
import { createPricingController } from './controllers/pricingController.js';
import { createPricingRouter } from './routes/pricingRoutes.js';

export function createApp({ serviceToken, logger = createLogger('pricing-service') }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));
  app.use(createRequestIdMiddleware(logger));

  app.use(createHealthRouter({ serviceName: 'pricing-service' }));
  app.use(requireServiceToken(serviceToken));

  const controller = createPricingController();
  app.use(createPricingRouter(controller));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}

