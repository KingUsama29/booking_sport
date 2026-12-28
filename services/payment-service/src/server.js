import {
  createDbPool,
  createLogger,
  createServiceClient,
  registerGracefulShutdown,
} from '@booking-sport/shared';
import { getEnv } from './config/env.js';
import { createMidtransClient } from './services/midtransClient.js';
import { createApp } from './app.js';

const env = getEnv();
const logger = createLogger('payment-service', env.LOG_LEVEL);
const pool = createDbPool({ connectionString: env.PAYMENT_DB_URL, logger });

const midtransClient = createMidtransClient({
  serverKey: env.MIDTRANS_SERVER_KEY,
  snapUrl: env.MIDTRANS_SNAP_URL,
  apiBaseUrl: env.MIDTRANS_API_BASE_URL,
  timeoutMs: env.MIDTRANS_TIMEOUT_MS,
});

const bookingClient = createServiceClient({
  baseUrl: env.BOOKING_SERVICE_URL,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS,
});

const app = createApp({
  pool,
  midtransClient,
  bookingClient,
  midtransServerKey: env.MIDTRANS_SERVER_KEY,
  expiryMinutes: env.BOOKING_EXPIRY_MINUTES,
  serviceToken: env.INTERNAL_SERVICE_TOKEN,
  logger,
});

const server = app.listen(env.PAYMENT_SERVICE_PORT, () => {
  logger.info({ port: env.PAYMENT_SERVICE_PORT }, 'payment-service listening');
});

registerGracefulShutdown({
  server,
  logger,
  serviceName: 'payment-service',
  onClose: () => pool.end(),
});

