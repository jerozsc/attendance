import { randomBytes, scryptSync } from 'node:crypto';

const password = process.argv[2] ?? process.env.ADMIN_INITIAL_PASSWORD;
if (!password) {
  console.error("Usage: npm run hash-password -- 'your-password'");
  process.exit(1);
}

const cost = 32768;
const blockSize = 8;
const parallelization = 1;
const salt = randomBytes(16);
const key = scryptSync(password, salt, 64, {
  N: cost,
  r: blockSize,
  p: parallelization,
  maxmem: 128 * 1024 * 1024,
});

// Dot-separated on purpose: Next.js expands `$` in .env files, which would corrupt a `$`-delimited hash.
console.log(
  ['scrypt', cost, blockSize, parallelization, salt.toString('base64url'), key.toString('base64url')].join('.'),
);
