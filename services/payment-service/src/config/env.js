import { z } from 'zod';
import { parseEnv } from '@booking-sport/shared';

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  LOG_LEVEL: z.string().default('info'),
  PAYMENT_SERVICE_PORT: z.coerce.number().int().positive().default(3007),
  PAYMENT_DB_URL: z.string().min(1, 'PAYMENT_DB_URL is required'),
  BOOKING_SERVICE_URL: z.string().url('BOOKING_SERVICE_URL must be a valid URL'),
  INTERNAL_SERVICE_TOKEN: z.string().min(16, 'INTERNAL_SERVICE_TOKEN must be at least 16 chars'),
  INTERNAL_HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
  MIDTRANS_SERVER_KEY: z.string().min(10, 'MIDTRANS_SERVER_KEY is required and must not be empty'),
  MIDTRANS_SNAP_URL: z
    .string()
    .url()
    .default('https://app.sandbox.midtrans.com/snap/v1/transactions'),
  MIDTRANS_API_BASE_URL: z.string().url().default('https://api.sandbox.midtrans.com'),
  MIDTRANS_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  BOOKING_EXPIRY_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
});

export function getEnv(source = process.env) {
  return parseEnv(envSchema, source);
}

