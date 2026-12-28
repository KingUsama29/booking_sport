import express from 'express';
import {
  createErrorHandler,
  createHealthRouter,
  createLogger,
  createRequestIdMiddleware,
  notFoundHandler,
  requireServiceToken,
} from '@booking-sport/shared';
import { createKatalogService } from './services/katalogService.js';
import { createKatalogController } from './controllers/katalogController.js';
import { createKatalogRouter } from './routes/katalogRoutes.js';

export function createApp({
  venueClient,
  bookingClient,
  pricingClient,
  serviceToken,
  logger = createLogger('katalog-aggregator'),
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50kb' }));
  app.use(createRequestIdMiddleware(logger));

  app.use(createHealthRouter({ serviceName: 'katalog-aggregator' }));
  app.use(requireServiceToken(serviceToken));

  const service = createKatalogService({ venueClient, bookingClient, pricingClient, logger });
  const controller = createKatalogController(service);
  app.use(createKatalogRouter(controller));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}

