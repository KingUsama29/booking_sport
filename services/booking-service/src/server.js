import {
  createDbPool,
  createLogger,
  createServiceClient,
  registerGracefulShutdown,
} from '@booking-sport/shared';
import { getEnv } from './config/env.js';
import { createApp } from './app.js';
import { startExpiryCron } from './jobs/expiryCron.js';

const env = getEnv();
const logger = createLogger('booking-service', env.LOG_LEVEL);
const pool = createDbPool({ connectionString: env.BOOKING_DB_URL, logger });

const venueClient = createServiceClient({
  baseUrl: env.VENUE_SERVICE_URL,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS,
});
const pricingClient = createServiceClient({
  baseUrl: env.PRICING_SERVICE_URL,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS,
});
const paymentClient = createServiceClient({
  baseUrl: env.PAYMENT_SERVICE_URL,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS + 3000, // allow Midtrans Snap call inside payment-service
});
const notificationClient = createServiceClient({
  baseUrl: env.NOTIFICATION_SERVICE_URL,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS,
});
const userClient = createServiceClient({
  baseUrl: env.USER_SERVICE_URL,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS,
});

const app = createApp({
  pool,
  venueClient,
  pricingClient,
  paymentClient,
  notificationClient,
  userClient,
  expiryMinutes: env.BOOKING_EXPIRY_MINUTES,
  cronGraceSeconds: env.BOOKING_CRON_GRACE_SECONDS,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  logger,
});

const cronTask = startExpiryCron({
  bookingService: app.locals.bookingService,
  schedule: env.BOOKING_CRON_SCHEDULE,
  logger,
});

const server = app.listen(env.BOOKING_SERVICE_PORT, () => {
  logger.info(
    { port: env.BOOKING_SERVICE_PORT, cron: env.BOOKING_CRON_SCHEDULE },
    'booking-service listening'
  );
});

registerGracefulShutdown({
  server,
  logger,
  serviceName: 'booking-service',
  onClose: async () => {
    cronTask.stop();
    await pool.end();
  },
});

