import { useCallback, useEffect, useMemo, useRef } from 'react';

const SETTLE_AT_MS = [50, 150, 350, 700];

export function useSettleTimers(scope: string | null | undefined) {
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const stop = useCallback(() => {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current = [];
  }, []);
  const start = useCallback((land: () => void) => {
    timers.current = SETTLE_AT_MS.map((ms) => setTimeout(land, ms));
  }, []);
  useEffect(() => stop, [stop, scope]);
  return useMemo(() => ({ start, stop }), [start, stop]);
}
