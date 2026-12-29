import { useLayoutEffect, useState } from 'react';

export function keyboardInset(win: {
  innerHeight: number;
  visualViewport: Pick<VisualViewport, 'height' | 'offsetTop'> | null;
}): number {
  const viewport = win.visualViewport;
  if (!viewport) return 0;
  return Math.max(0, Math.round(win.innerHeight - viewport.height - viewport.offsetTop));
}

export function useKeyboardInset(enabled: boolean): number {
  return useKeyboardViewport(enabled)?.inset ?? 0;
}

export function useKeyboardViewport(enabled: boolean, paused = false) {
  const [bounds, setBounds] = useState<{
    inset: number;
    top: number;
    height: number;
  } | null>(null);
  useLayoutEffect(() => {
    if (paused) return;
    const viewport = window.visualViewport;
    if (!enabled || !viewport) {
      setBounds(null);
      return;
    }
    const update = () => {
      const inset = keyboardInset(window);
      const { offsetTop: top, height } = viewport;
      setBounds(inset || top ? { inset, top, height } : null);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, [enabled, paused]);
  return enabled ? bounds : null;
}
