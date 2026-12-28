import { createLogger, registerGracefulShutdown } from '@booking-sport/shared';
import { getEnv } from './config/env.js';
import { createApp } from './app.js';

const env = getEnv();
const logger = createLogger('api-gateway', env.LOG_LEVEL);

const app = createApp({
  services: {
    auth: env.AUTH_SERVICE_URL,
    user: env.USER_SERVICE_URL,
    venue: env.VENUE_SERVICE_URL,
    booking: env.BOOKING_SERVICE_URL,
    payment: env.PAYMENT_SERVICE_URL,
    katalog: env.KATALOG_AGGREGATOR_URL,
    laporan: env.LAPORAN_AGGREGATOR_URL,
  },
  jwtPublicKey: env.jwtPublicKey,
  jwtIssuer: env.JWT_ISSUER,
  jwtAudience: env.JWT_AUDIENCE,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  allowedOrigins: env.allowedOrigins,
  logger,
});

const server = app.listen(env.API_GATEWAY_PORT, () => {
  logger.info({ port: env.API_GATEWAY_PORT }, 'api-gateway listening (single public entry point)');
});

registerGracefulShutdown({
  server,
  logger,
  serviceName: 'api-gateway',
});

