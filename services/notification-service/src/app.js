import express from 'express';
import {
  createErrorHandler,
  createHealthRouter,
  createLogger,
  createRequestIdMiddleware,
  notFoundHandler,
  requireServiceToken,
} from '@booking-sport/shared';
import { createNotificationService } from './services/notificationService.js';
import { createNotificationController } from './controllers/notificationController.js';
import { createNotificationRouter } from './routes/notificationRoutes.js';

export function createApp({
  transporter,
  smtpFrom = 'no-reply@bookingsport.local',
  serviceToken,
  logger = createLogger('notification-service'),
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(createRequestIdMiddleware(logger));

  app.use(createHealthRouter({ serviceName: 'notification-service' }));
  app.use(requireServiceToken(serviceToken));

  const service = createNotificationService({ transporter, smtpFrom });
  const controller = createNotificationController(service);
  app.use(createNotificationRouter(controller));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}

