import { createDbPool, createLogger, registerGracefulShutdown } from '@booking-sport/shared';
import { getEnv } from './config/env.js';
import { createApp } from './app.js';

const env = getEnv();
const logger = createLogger('venue-service', env.LOG_LEVEL);
const pool = createDbPool({ connectionString: env.VENUE_DB_URL, logger });
const app = createApp({ pool, serviceToken: env.INTERNAL_SERVICE_TOKEN, logger });

const server = app.listen(env.VENUE_SERVICE_PORT, () => {
  logger.info({ port: env.VENUE_SERVICE_PORT }, 'venue-service listening');
});

registerGracefulShutdown({
  server,
  logger,
  serviceName: 'venue-service',
  onClose: () => pool.end(),
});

