import { z } from 'zod';
import { parseEnv, readKeyFile } from '@booking-sport/shared';

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  LOG_LEVEL: z.string().default('info'),
  API_GATEWAY_PORT: z.coerce.number().int().positive().default(3000),
  INTERNAL_SERVICE_TOKEN: z.string().min(16, 'INTERNAL_SERVICE_TOKEN must be at least 16 chars'),
  JWT_PUBLIC_KEY_PATH: z.string().min(1, 'JWT_PUBLIC_KEY_PATH is required'),
  JWT_ISSUER: z.string().min(1).default('booking-sport-auth'),
  JWT_AUDIENCE: z.string().min(1).default('booking-sport-api'),
  CORS_ALLOWED_ORIGINS: z.string().default('http://localhost:3000'),
  AUTH_SERVICE_URL: z.string().url(),
  USER_SERVICE_URL: z.string().url(),
  VENUE_SERVICE_URL: z.string().url(),
  BOOKING_SERVICE_URL: z.string().url(),
  PAYMENT_SERVICE_URL: z.string().url(),
  KATALOG_AGGREGATOR_URL: z.string().url(),
  LAPORAN_AGGREGATOR_URL: z.string().url(),
});

export function getEnv(source = process.env) {
  const env = parseEnv(envSchema, source);
  const jwtPublicKey = readKeyFile(env.JWT_PUBLIC_KEY_PATH, 'JWT RS256 Public Key');
  const allowedOrigins = env.CORS_ALLOWED_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return { ...env, jwtPublicKey, allowedOrigins };
}

