import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { holdInView } from './hold-in-view';

export function useAskReach({
  ask,
  scroller,
  placed,
  begin,
}: {
  ask: string | null;
  scroller: RefObject<HTMLDivElement | null>;
  placed: unknown;
  begin: () => void;
}) {
  const [away, setAway] = useState(false);
  const release = useRef<() => void>(undefined);
  useEffect(() => () => release.current?.(), [ask]);
  useEffect(() => {
    const card = ask ? document.getElementById(ask) : null;
    if (!card || !scroller.current || typeof IntersectionObserver === 'undefined') {
      setAway(false);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        const view = entry?.rootBounds;
        if (!entry || !view) return;
        const { bottom } = entry.boundingClientRect;
        setAway(bottom > view.bottom + 1 || bottom < view.top);
      },
      { root: scroller.current, threshold: [0, 0.25, 0.5, 0.75, 0.9, 1] },
    );
    observer.observe(card);
    return () => observer.disconnect();
  }, [ask, scroller, placed]);
  const show = useCallback(() => {
    const card = ask ? document.getElementById(ask) : null;
    if (!card || !scroller.current) return;
    begin();
    release.current?.();
    release.current = holdInView(scroller.current, card);
    card.focus({ preventScroll: true });
  }, [ask, scroller, begin]);
  return away ? show : undefined;
}
