import { createDbPool, createLogger, registerGracefulShutdown } from '@booking-sport/shared';
import { getEnv } from './config/env.js';
import { createApp } from './app.js';

const env = getEnv();
const logger = createLogger('user-service', env.LOG_LEVEL);
const pool = createDbPool({ connectionString: env.USER_DB_URL, logger });
const app = createApp({ pool, serviceToken: env.INTERNAL_SERVICE_TOKEN, logger });

const server = app.listen(env.USER_SERVICE_PORT, () => {
  logger.info({ port: env.USER_SERVICE_PORT }, 'user-service listening');
});

registerGracefulShutdown({
  server,
  logger,
  serviceName: 'user-service',
  onClose: () => pool.end(),
});

