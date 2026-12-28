import { z } from 'zod';
import { parseEnv } from '@booking-sport/shared';

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  LOG_LEVEL: z.string().default('info'),
  KATALOG_AGGREGATOR_PORT: z.coerce.number().int().positive().default(3008),
  VENUE_SERVICE_URL: z.string().url('VENUE_SERVICE_URL must be a valid URL'),
  BOOKING_SERVICE_URL: z.string().url('BOOKING_SERVICE_URL must be a valid URL'),
  PRICING_SERVICE_URL: z.string().url('PRICING_SERVICE_URL must be a valid URL'),
  INTERNAL_SERVICE_TOKEN: z.string().min(16, 'INTERNAL_SERVICE_TOKEN must be at least 16 chars'),
  INTERNAL_HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
});

export function getEnv(source = process.env) {
  return parseEnv(envSchema, source);
}

