import 'server-only';
import { cookies } from 'next/headers';
import {
  createHostSessionToken,
  HOST_COOKIE,
  HOST_SESSION_MAX_AGE,
  verifyAdminCredentials,
  verifyHostSessionToken,
  type HostSession,
} from './admin-core';

export { createHostSessionToken, HOST_COOKIE, HOST_SESSION_MAX_AGE, verifyAdminCredentials, verifyHostSessionToken };
export type { HostSession };

export async function getHostSession(): Promise<HostSession | null> {
  const store = await cookies();
  return verifyHostSessionToken(store.get(HOST_COOKIE)?.value);
}
