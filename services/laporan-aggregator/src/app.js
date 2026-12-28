import express from 'express';
import {
  createErrorHandler,
  createHealthRouter,
  createLogger,
  createRequestIdMiddleware,
  notFoundHandler,
  requireServiceToken,
} from '@booking-sport/shared';
import { createLaporanService } from './services/laporanService.js';
import { createLaporanController } from './controllers/laporanController.js';
import { createLaporanRouter } from './routes/laporanRoutes.js';

export function createApp({
  venueClient,
  bookingClient,
  paymentClient,
  serviceToken,
  logger = createLogger('laporan-aggregator'),
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50kb' }));
  app.use(createRequestIdMiddleware(logger));

  app.use(createHealthRouter({ serviceName: 'laporan-aggregator' }));
  app.use(requireServiceToken(serviceToken));

  const service = createLaporanService({ venueClient, bookingClient, paymentClient, logger });
  const controller = createLaporanController(service);
  app.use(createLaporanRouter(controller));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}

