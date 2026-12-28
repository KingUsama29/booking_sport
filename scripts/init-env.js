import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const examplePath = resolve(rootDir, '.env.example');
const envPath = resolve(rootDir, '.env');

if (existsSync(envPath)) {
  console.log('.env already exists — skipping so your local secrets are preserved.');
  process.exit(0);
}

const template = readFileSync(examplePath, 'utf8');
const serviceToken = randomBytes(32).toString('hex');
const rendered = template.replace(
  'INTERNAL_SERVICE_TOKEN=REPLACE_WITH_SECURE_RANDOM_TOKEN',
  `INTERNAL_SERVICE_TOKEN=${serviceToken}`
);

writeFileSync(envPath, rendered, { mode: 0o600 });
console.log('Created .env from .env.example with a random INTERNAL_SERVICE_TOKEN.');
console.log('Next step: open .env and set your real MIDTRANS_SERVER_KEY before live sandbox testing.');

