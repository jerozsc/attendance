'use client';

import { useEffect, useState } from 'react';

/** Milliseconds to add to the browser clock so countdowns follow Supabase's clock, not the device's. */
export function useServerClockOffset(serverNow: string | null | undefined): number {
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    if (!serverNow) return;
    const parsed = Date.parse(serverNow);
    if (Number.isFinite(parsed)) setOffset(parsed - Date.now());
  }, [serverNow]);

  return offset;
}

/**
 * Re-renders a few times a second only while a countdown needs it.
 * The first render uses the server timestamp so SSR and hydration agree; the browser clock takes over after mount.
 */
export function useTicker(active: boolean, initialNow?: string | null): number {
  const [now, setNow] = useState(() => {
    const parsed = initialNow ? Date.parse(initialNow) : NaN;
    return Number.isFinite(parsed) ? parsed : 0;
  });

  useEffect(() => {
    setNow(Date.now());
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [active]);

  return now;
}
