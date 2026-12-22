'use client';

const STORAGE_KEY = 'quiz_participant_device_v1';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,200}$/;
let memoryToken: string | null = null;

function makeToken(): string {
  const crypto = globalThis.crypto;
  if (!crypto) throw new Error('当前浏览器不支持安全登录凭证');
  if (typeof crypto.randomUUID === 'function') return `${crypto.randomUUID()}${crypto.randomUUID()}`;
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function readStoredToken(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return memoryToken;
  }
}

/** Reads the durable device token. Returns null during SSR or before first registration. */
export function getParticipantToken(): string | null {
  if (typeof window === 'undefined') return memoryToken;
  const token = readStoredToken();
  return token && TOKEN_PATTERN.test(token) ? token : null;
}

/** Returns the existing device token, or creates and stores one for a first registration. */
export function getOrCreateParticipantToken(): string {
  const existing = getParticipantToken();
  if (existing) return existing;
  const token = makeToken();
  memoryToken = token;
  try {
    window.localStorage.setItem(STORAGE_KEY, token);
  } catch {
    // Private/storage-restricted browsers keep the token in memory for this tab.
  }
  return token;
}

/** Used by the explicit switch-identity action. Normal leaving never clears the token. */
export function clearParticipantToken(): void {
  memoryToken = null;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be unavailable in hardened browsers; clearing in-memory is the fallback.
  }
}
