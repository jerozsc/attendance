import { createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto';

export const HOST_COOKIE = 'quiz_host_session';
export const HOST_SESSION_MAX_AGE = 8 * 60 * 60;

export interface HostSession {
  username: string;
  expiresAt: number;
}

function env(name: string): string {
  return process.env[name]?.trim() ?? '';
}

function safeEqualText(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}

function verifyPassword(password: string): boolean {
  // Dot-separated because Next.js expands `$` in .env values.
  const stored = env('ADMIN_PASSWORD_HASH');
  const parts = stored.split('.');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const [cost, blockSize, parallelization] = parts.slice(1, 4).map(Number);
  if (cost !== 32768 || blockSize !== 8 || parallelization !== 1) return false;

  try {
    const salt = Buffer.from(parts[4], 'base64url');
    const expected = Buffer.from(parts[5], 'base64url');
    if (salt.length < 16 || expected.length !== 64) return false;
    const actual = scryptSync(password, salt, expected.length, {
      N: cost,
      r: blockSize,
      p: parallelization,
      maxmem: 128 * 1024 * 1024,
    });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** Fixed single host account from env; no registration, no Supabase email flow. */
export function verifyAdminCredentials(username: string, password: string): boolean {
  const expectedUsername = env('ADMIN_USERNAME');
  if (!expectedUsername || !env('ADMIN_PASSWORD_HASH')) return false;
  // Evaluate both checks so the username is not distinguishable by timing.
  const usernameOk = safeEqualText(username, expectedUsername);
  const passwordOk = verifyPassword(password);
  return usernameOk && passwordOk;
}

function sign(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export function createHostSessionToken(username: string, nowMs = Date.now()): string {
  const secret = env('SESSION_SECRET');
  if (secret.length < 32) throw new Error('SESSION_SECRET 未配置或长度不足');
  const expiresAt = Math.floor(nowMs / 1000) + HOST_SESSION_MAX_AGE;
  const payload = Buffer.from(JSON.stringify({ sub: username, exp: expiresAt })).toString('base64url');
  return `${payload}.${sign(payload, secret)}`;
}

export function verifyHostSessionToken(token: string | undefined, nowMs = Date.now()): HostSession | null {
  const secret = env('SESSION_SECRET');
  const expectedUsername = env('ADMIN_USERNAME');
  if (!token || !secret || secret.length < 32 || !expectedUsername) return null;

  const [payload, signature, ...rest] = token.split('.');
  if (!payload || !signature || rest.length) return null;

  try {
    const expectedSignature = Buffer.from(sign(payload, secret));
    const actualSignature = Buffer.from(signature);
    if (expectedSignature.length !== actualSignature.length || !timingSafeEqual(expectedSignature, actualSignature)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const { sub, exp } = parsed as { sub?: unknown; exp?: unknown };
    if (sub !== expectedUsername || typeof exp !== 'number' || exp <= Math.floor(nowMs / 1000)) return null;
    if (exp > Math.floor(nowMs / 1000) + HOST_SESSION_MAX_AGE + 60) return null;
    return { username: sub, expiresAt: exp };
  } catch {
    return null;
  }
}
