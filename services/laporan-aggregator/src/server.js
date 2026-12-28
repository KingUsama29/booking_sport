import { createLogger, createServiceClient, registerGracefulShutdown } from '@booking-sport/shared';
import { getEnv } from './config/env.js';
import { createApp } from './app.js';

const env = getEnv();
const logger = createLogger('laporan-aggregator', env.LOG_LEVEL);

const venueClient = createServiceClient({
  baseUrl: env.VENUE_SERVICE_URL,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS,
});
const bookingClient = createServiceClient({
  baseUrl: env.BOOKING_SERVICE_URL,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS,
});
const paymentClient = createServiceClient({
  baseUrl: env.PAYMENT_SERVICE_URL,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS,
});

const app = createApp({
  venueClient,
  bookingClient,
  paymentClient,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  logger,
});

const server = app.listen(env.LAPORAN_AGGREGATOR_PORT, () => {
  logger.info({ port: env.LAPORAN_AGGREGATOR_PORT }, 'laporan-aggregator listening');
});

registerGracefulShutdown({
  server,
  logger,
  serviceName: 'laporan-aggregator',
});

