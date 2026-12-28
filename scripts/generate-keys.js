import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const keysDir = resolve(rootDir, 'keys');
const privateKeyPath = resolve(keysDir, 'jwt-private.pem');
const publicKeyPath = resolve(keysDir, 'jwt-public.pem');

const force = process.argv.includes('--force');

if (!force && existsSync(privateKeyPath) && existsSync(publicKeyPath)) {
  console.log('RS256 keypair already exists in keys/. Pass --force to regenerate.');
  process.exit(0);
}

mkdirSync(keysDir, { recursive: true });

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: {
    type: 'spki',
    format: 'pem',
  },
  privateKeyEncoding: {
    type: 'pkcs8',
    format: 'pem',
  },
});

writeFileSync(privateKeyPath, privateKey, { mode: 0o600 });
writeFileSync(publicKeyPath, publicKey, { mode: 0o644 });

console.log('Generated 2048-bit RS256 JWT keypair:');
console.log(`  - Private key (auth-service ONLY): ${privateKeyPath}`);
console.log(`  - Public key (api-gateway & verifiers): ${publicKeyPath}`);

