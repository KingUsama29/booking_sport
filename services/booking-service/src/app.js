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
import { createBookingRepository } from './repositories/bookingRepository.js';
import { createBookingService } from './services/bookingService.js';
import { createBookingController } from './controllers/bookingController.js';
import { createBookingRouter } from './routes/bookingRoutes.js';

export function createApp({
  pool,
  venueClient,
  pricingClient,
  paymentClient,
  notificationClient,
  userClient = null,
  expiryMinutes = 15,
  cronGraceSeconds = 30,
  nowProvider = () => new Date(),
  serviceToken,
  logger = createLogger('booking-service'),
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(createRequestIdMiddleware(logger));

  app.use(
    createHealthRouter({
      serviceName: 'booking-service',
      checkReady: () => checkDbHealth(pool),
    })
  );

  app.use(requireServiceToken(serviceToken));

  const repository = createBookingRepository(pool);
  const bookingService = createBookingService({
    bookingRepository: repository,
    venueClient,
    pricingClient,
    paymentClient,
    notificationClient,
    userClient,
    expiryMinutes,
    cronGraceSeconds,
    nowProvider,
    logger,
  });
  const controller = createBookingController(bookingService);
  app.use(createBookingRouter(controller));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  // Attach bookingService so server.js / tests can invoke reconciliation directly
  app.locals.bookingService = bookingService;
  return app;
}

