import { useCallback, useEffect, useState, type RefObject } from 'react';

const HEADER = 64;
const READABLE = 24;

export function useFailureSeen({
  failure,
  scroller,
  placed,
}: {
  failure: string | null;
  scroller: RefObject<HTMLDivElement | null>;
  placed: unknown;
}) {
  const [seen, setSeen] = useState(false);
  const check = useCallback(() => {
    const view = scroller.current?.getBoundingClientRect();
    const row =
      failure === null
        ? null
        : scroller.current
            ?.querySelector(`[data-row-key="${CSS.escape(failure)}"]`)
            ?.getBoundingClientRect();
    setSeen(
      !!view &&
        !!row &&
        row.height > 0 &&
        row.top + READABLE <= view.bottom &&
        row.bottom - READABLE >= view.top + HEADER,
    );
  }, [failure, scroller]);
  useEffect(() => {
    const view = scroller.current;
    const frame = requestAnimationFrame(check);
    if (!view || typeof ResizeObserver === 'undefined') return () => cancelAnimationFrame(frame);
    const observer = new ResizeObserver(check);
    observer.observe(view);
    if (view.firstElementChild) observer.observe(view.firstElementChild);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [check, scroller, placed]);
  return { failureSeen: seen, checkFailureSeen: check };
}
