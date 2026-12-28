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
import { createUserRepository } from './repositories/userRepository.js';
import { createUserService } from './services/userService.js';
import { createUserController } from './controllers/userController.js';
import { createUserRouter } from './routes/userRoutes.js';

export function createApp({ pool, serviceToken, logger = createLogger('user-service') }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(createRequestIdMiddleware(logger));

  app.use(
    createHealthRouter({
      serviceName: 'user-service',
      checkReady: () => checkDbHealth(pool),
    })
  );

  app.use(requireServiceToken(serviceToken));

  const repository = createUserRepository(pool);
  const service = createUserService(repository);
  const controller = createUserController(service);
  app.use(createUserRouter(controller));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}

