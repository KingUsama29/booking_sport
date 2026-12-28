import { z } from 'zod';
import { parseEnv } from '@booking-sport/shared';

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  LOG_LEVEL: z.string().default('info'),
  BOOKING_SERVICE_PORT: z.coerce.number().int().positive().default(3006),
  BOOKING_DB_URL: z.string().min(1, 'BOOKING_DB_URL is required'),
  VENUE_SERVICE_URL: z.string().url('VENUE_SERVICE_URL must be a valid URL'),
  PRICING_SERVICE_URL: z.string().url('PRICING_SERVICE_URL must be a valid URL'),
  PAYMENT_SERVICE_URL: z.string().url('PAYMENT_SERVICE_URL must be a valid URL'),
  NOTIFICATION_SERVICE_URL: z.string().url('NOTIFICATION_SERVICE_URL must be a valid URL'),
  USER_SERVICE_URL: z.string().url('USER_SERVICE_URL must be a valid URL'),
  INTERNAL_SERVICE_TOKEN: z.string().min(16, 'INTERNAL_SERVICE_TOKEN must be at least 16 chars'),
  INTERNAL_HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
  BOOKING_EXPIRY_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
  BOOKING_CRON_GRACE_SECONDS: z.coerce.number().int().min(0).max(300).default(30),
  BOOKING_CRON_SCHEDULE: z.string().min(5).default('* * * * *'),
});

export function getEnv(source = process.env) {
  return parseEnv(envSchema, source);
}

