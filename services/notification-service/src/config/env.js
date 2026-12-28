import { z } from 'zod';
import { parseEnv } from '@booking-sport/shared';

const boolString = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    return val.toLowerCase() === 'true';
  });

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  LOG_LEVEL: z.string().default('info'),
  NOTIFICATION_SERVICE_PORT: z.coerce.number().int().positive().default(3003),
  INTERNAL_SERVICE_TOKEN: z.string().min(16, 'INTERNAL_SERVICE_TOKEN must be at least 16 chars'),
  SMTP_HOST: z.string().min(1).default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_SECURE: boolString.default(false),
  SMTP_REQUIRE_TLS: boolString.default(false),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().email().default('no-reply@bookingsport.local'),
});

export function getEnv(source = process.env) {
  return parseEnv(envSchema, source);
}

