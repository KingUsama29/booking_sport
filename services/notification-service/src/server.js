import { createLogger, registerGracefulShutdown } from '@booking-sport/shared';
import { getEnv } from './config/env.js';
import { createSmtpTransport } from './services/notificationService.js';
import { createApp } from './app.js';

const env = getEnv();
const logger = createLogger('notification-service', env.LOG_LEVEL);
const transporter = createSmtpTransport(env);

const app = createApp({
  transporter,
  smtpFrom: env.SMTP_FROM,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  logger,
});

const server = app.listen(env.NOTIFICATION_SERVICE_PORT, () => {
  logger.info({ port: env.NOTIFICATION_SERVICE_PORT }, 'notification-service listening');
});

registerGracefulShutdown({
  server,
  logger,
  serviceName: 'notification-service',
  onClose: () => {
    if (typeof transporter.close === 'function') {
      transporter.close();
    }
  },
});

