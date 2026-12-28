import express from 'express';
import {
  checkDbHealth,
  createErrorHandler,
  createHealthRouter,
  createLogger,
  createRequestIdMiddleware,
  notFoundHandler,
  requireServiceToken,
} from '@booking-sport/shared';
import { createPaymentRepository } from './repositories/paymentRepository.js';
import { createPaymentService } from './services/paymentService.js';
import { createPaymentController } from './controllers/paymentController.js';
import { createPaymentRouter } from './routes/paymentRoutes.js';

export function createApp({
  pool,
  midtransClient,
  bookingClient,
  midtransServerKey,
  expiryMinutes = 15,
  serviceToken,
  logger = createLogger('payment-service'),
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(createRequestIdMiddleware(logger));

  app.use(
    createHealthRouter({
      serviceName: 'payment-service',
      checkReady: () => checkDbHealth(pool),
    })
  );

  app.use(requireServiceToken(serviceToken));

  const repository = createPaymentRepository(pool);
  const service = createPaymentService({
    paymentRepository: repository,
    midtransClient,
    bookingClient,
    midtransServerKey,
    expiryMinutes,
  });
  const controller = createPaymentController(service);
  app.use(createPaymentRouter(controller));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}

