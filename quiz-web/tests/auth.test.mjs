import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import test from 'node:test';

function hashPassword(password) {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
  return ['scrypt', 32768, 8, 1, salt.toString('base64url'), key.toString('base64url')].join('.');
}

test('fixed host credentials and signed session tokens', async () => {
  const password = 'A-test-password-9!';
  const sessionSecret = randomBytes(32).toString('base64url');
  Object.assign(process.env, {
    ADMIN_USERNAME: 'host-test',
    ADMIN_PASSWORD_HASH: hashPassword(password),
    SESSION_SECRET: sessionSecret,
  });

  const auth = await import('../lib/admin-core.ts');
  const now = 1_800_000_000_000;

  assert.equal(auth.verifyAdminCredentials('host-test', password), true);
  assert.equal(auth.verifyAdminCredentials('other', password), false);
  assert.equal(auth.verifyAdminCredentials('host-test', 'wrong'), false);
  assert.equal(auth.verifyAdminCredentials('host-test', `${password} `), false);
  assert.equal(auth.verifyAdminCredentials(' host-test ', password), false);
  assert.equal(auth.verifyAdminCredentials('', password), false);

  const token = auth.createHostSessionToken('host-test', now);
  assert.equal(token.split('.').length, 2);
  const verified = auth.verifyHostSessionToken(token, now + 1000);
  assert.deepEqual(verified, {
    username: 'host-test',
    expiresAt: Math.floor(now / 1000) + auth.HOST_SESSION_MAX_AGE,
  });

  // Tampered payload with the original signature is rejected.
  const [payload, signature] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ sub: 'host-test', exp: 9_999_999_999 })).toString('base64url');
  assert.equal(auth.verifyHostSessionToken(`${forged}.${signature}`, now), null);
  // Tampered signature is rejected.
  assert.equal(auth.verifyHostSessionToken(`${payload}.${signature.slice(0, -2)}AA`, now), null);
  // Expiry is enforced, with no grace beyond the 60s clock allowance.
  assert.equal(auth.verifyHostSessionToken(token, now + auth.HOST_SESSION_MAX_AGE * 1000), null);
  // Token for another account is rejected.
  assert.equal(auth.verifyHostSessionToken(auth.createHostSessionToken('somebody-else', now), now), null);
  // Garbage and wrong-secret tokens are rejected rather than throwing.
  assert.equal(auth.verifyHostSessionToken(undefined, now), null);
  assert.equal(auth.verifyHostSessionToken('', now), null);
  assert.equal(auth.verifyHostSessionToken('abc', now), null);
  assert.equal(auth.verifyHostSessionToken('a.b.c', now), null);
  process.env.SESSION_SECRET = randomBytes(32).toString('base64url');
  assert.equal(auth.verifyHostSessionToken(token, now), null);
  process.env.SESSION_SECRET = sessionSecret;

  // Misconfigured hashes never authenticate anyone.
  for (const badHash of ['', 'plain-text', 'scrypt$1$2$3$4$5', 'scrypt.32768.8.1.short.short']) {
    process.env.ADMIN_PASSWORD_HASH = badHash;
    assert.equal(auth.verifyAdminCredentials('host-test', password), false);
  }
  delete process.env.ADMIN_PASSWORD_HASH;
  assert.equal(auth.verifyAdminCredentials('host-test', password), false);

  // A short session secret fails closed at creation time.
  process.env.ADMIN_PASSWORD_HASH = hashPassword(password);
  process.env.SESSION_SECRET = 'too-short';
  assert.throws(() => auth.createHostSessionToken('host-test', now), /SESSION_SECRET/);
});
