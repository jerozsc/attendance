'use server';

export interface LoginState {
  error: string;
}

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 10 * 60 * 1000;

type Attempt = { count: number; resetAt: number };

function attempts(): Map<string, Attempt> {
  const holder = globalThis as typeof globalThis & { __quizLoginAttempts?: Map<string, Attempt> };
  if (!holder.__quizLoginAttempts) holder.__quizLoginAttempts = new Map();
  return holder.__quizLoginAttempts;
}

function clearExpired(now: number) {
  for (const [key, entry] of attempts()) {
    if (entry.resetAt <= now) attempts().delete(key);
  }
}

export async function loginAction(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const { createHostSessionToken, HOST_COOKIE, HOST_SESSION_MAX_AGE, verifyAdminCredentials } = await import('@/lib/admin-auth');
  const { cookies, headers } = await import('next/headers');
  const { redirect } = await import('next/navigation');

  const username = typeof formData.get('username') === 'string' ? String(formData.get('username')).trim() : '';
  const password = typeof formData.get('password') === 'string' ? String(formData.get('password')) : '';

  if (!username || !password) return { error: '请输入账号和密码' };

  const requestHeaders = await headers();
  const ip = requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() || requestHeaders.get('x-real-ip') || 'local';
  const now = Date.now();
  clearExpired(now);

  const current = attempts().get(ip);
  if (current && current.resetAt > now && current.count >= MAX_ATTEMPTS) {
    return { error: '尝试次数过多，请 10 分钟后再试' };
  }

  if (!verifyAdminCredentials(username, password)) {
    if (!current || current.resetAt <= now) {
      attempts().set(ip, { count: 1, resetAt: now + WINDOW_MS });
    } else {
      current.count += 1;
    }
    // A short delay blunts scripted guessing even across serverless instances.
    await new Promise((resolve) => setTimeout(resolve, 350));
    return { error: '账号或密码不正确' };
  }

  attempts().delete(ip);

  let token: string;
  try {
    token = createHostSessionToken(username);
  } catch {
    return { error: '登录服务尚未配置，请检查 SESSION_SECRET 环境变量' };
  }

  const store = await cookies();
  store.set(HOST_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: HOST_SESSION_MAX_AGE,
  });

  redirect('/host');
  return { error: '' };
}
