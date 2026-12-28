import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const WORKSPACE_ROOT = resolve(__dirname, '..', '..', '..');

let envLoaded = false;

export function loadRootEnv(customPath = null) {
  if (envLoaded && !customPath) {
    return;
  }
  const envPath = customPath || resolve(WORKSPACE_ROOT, '.env');
  if (existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }
  if (!customPath) {
    envLoaded = true;
  }
}

export function parseEnv(schema, source = process.env) {
  loadRootEnv();
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}

export function readKeyFile(keyPath, label = 'PEM key') {
  if (!keyPath || typeof keyPath !== 'string') {
    throw new Error(`Missing path for ${label}`);
  }
  const resolvedPath = isAbsolute(keyPath) ? keyPath : resolve(WORKSPACE_ROOT, keyPath);
  if (!existsSync(resolvedPath)) {
    throw new Error(`${label} file not found at ${resolvedPath}`);
  }
  const content = readFileSync(resolvedPath, 'utf8').trim();
  if (!content.includes('BEGIN ') || !content.includes('END ')) {
    throw new Error(`${label} file at ${resolvedPath} is not a valid PEM key`);
  }
  return content;
}

