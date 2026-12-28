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
import { createVenueRepository } from './repositories/venueRepository.js';
import { createVenueService } from './services/venueService.js';
import { createVenueController } from './controllers/venueController.js';
import { createVenueRouter } from './routes/venueRoutes.js';

export function createApp({ pool, serviceToken, logger = createLogger('venue-service') }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(createRequestIdMiddleware(logger));

  app.use(
    createHealthRouter({
      serviceName: 'venue-service',
      checkReady: () => checkDbHealth(pool),
    })
  );

  app.use(requireServiceToken(serviceToken));

  const repository = createVenueRepository(pool);
  const service = createVenueService(repository);
  const controller = createVenueController(service);
  app.use(createVenueRouter(controller));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}

