import { useCallback, useEffect, useRef, useState } from 'react';

export const PULSE_MS = 600;
const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

let seenVisible = visible();
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    if (visible()) seenVisible = true;
  });

function usePulse() {
  const [pulsing, setPulsing] = useState(false);
  const owed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const play = useCallback(() => {
    owed.current = false;
    clearTimeout(timer.current);
    setPulsing(true);
    timer.current = setTimeout(() => setPulsing(false), PULSE_MS);
  }, []);
  useEffect(() => {
    const onVisible = () => {
      if (owed.current && visible()) play();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(timer.current);
    };
  }, [play]);
  const owe = useCallback(() => {
    if (visible()) play();
    else owed.current = true;
  }, [play]);
  return { pulsing, owe };
}

export function useChangePulse(count: number, watching: boolean): boolean {
  const { pulsing, owe } = usePulse();
  const previous = useRef(count);
  useEffect(() => {
    const before = previous.current;
    previous.current = count;
    if (count > before && !(watching && visible())) owe();
  }, [count, watching, owe]);
  return pulsing;
}

export function useArrivalPulse(): boolean {
  const { pulsing, owe } = usePulse();
  useEffect(() => {
    if (!visible() && seenVisible) owe();
  }, [owe]);
  return pulsing;
}
