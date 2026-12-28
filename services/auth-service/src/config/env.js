import { z } from 'zod';
import { parseEnv, readKeyFile } from '@booking-sport/shared';

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  LOG_LEVEL: z.string().default('info'),
  AUTH_SERVICE_PORT: z.coerce.number().int().positive().default(3001),
  USER_SERVICE_URL: z.string().url('USER_SERVICE_URL must be a valid URL'),
  INTERNAL_SERVICE_TOKEN: z.string().min(16, 'INTERNAL_SERVICE_TOKEN must be at least 16 chars'),
  INTERNAL_HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
  JWT_PRIVATE_KEY_PATH: z.string().min(1, 'JWT_PRIVATE_KEY_PATH is required'),
  JWT_ISSUER: z.string().min(1).default('booking-sport-auth'),
  JWT_AUDIENCE: z.string().min(1).default('booking-sport-api'),
  JWT_EXPIRES_IN: z.string().min(1).default('1h'),
});

export function getEnv(source = process.env) {
  const env = parseEnv(envSchema, source);
  const jwtPrivateKey = readKeyFile(env.JWT_PRIVATE_KEY_PATH, 'JWT RS256 Private Key');
  return { ...env, jwtPrivateKey };
}

