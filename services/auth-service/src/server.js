import { createLogger, createServiceClient, registerGracefulShutdown } from '@booking-sport/shared';
import { getEnv } from './config/env.js';
import { createApp } from './app.js';

const env = getEnv();
const logger = createLogger('auth-service', env.LOG_LEVEL);
const userClient = createServiceClient({
  baseUrl: env.USER_SERVICE_URL,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS,
});

const app = createApp({
  userClient,
  jwtPrivateKey: env.jwtPrivateKey,
  jwtIssuer: env.JWT_ISSUER,
  jwtAudience: env.JWT_AUDIENCE,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  logger,
});

const server = app.listen(env.AUTH_SERVICE_PORT, () => {
  logger.info({ port: env.AUTH_SERVICE_PORT }, 'auth-service listening');
});

registerGracefulShutdown({
  server,
  logger,
  serviceName: 'auth-service',
});

