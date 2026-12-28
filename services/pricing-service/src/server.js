import { createLogger, registerGracefulShutdown } from '@booking-sport/shared';
import { getEnv } from './config/env.js';
import { createApp } from './app.js';

const env = getEnv();
const logger = createLogger('pricing-service', env.LOG_LEVEL);
const app = createApp({ serviceToken: env.INTERNAL_SERVICE_TOKEN, logger });

const server = app.listen(env.PRICING_SERVICE_PORT, () => {
  logger.info({ port: env.PRICING_SERVICE_PORT }, 'pricing-service listening');
});

registerGracefulShutdown({
  server,
  logger,
  serviceName: 'pricing-service',
});

