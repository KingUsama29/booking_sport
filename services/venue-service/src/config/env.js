import { z } from 'zod';
import { parseEnv } from '@booking-sport/shared';

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  LOG_LEVEL: z.string().default('info'),
  VENUE_SERVICE_PORT: z.coerce.number().int().positive().default(3005),
  VENUE_DB_URL: z.string().min(1, 'VENUE_DB_URL is required'),
  INTERNAL_SERVICE_TOKEN: z.string().min(16, 'INTERNAL_SERVICE_TOKEN must be at least 16 chars'),
});

export function getEnv(source = process.env) {
  return parseEnv(envSchema, source);
}

