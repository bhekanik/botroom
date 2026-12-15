const HOLD_MS = 3000;
const READER_MOVES = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

export function holdInView(scroller: HTMLElement, target: HTMLElement): () => void {
  const land = () =>
    target.scrollIntoView({
      block: target.offsetHeight > scroller.clientHeight ? 'start' : 'center',
      behavior: 'instant',
    });
  land();
  const content = scroller.firstElementChild;
  const page = scroller.ownerDocument;
  if (!content || typeof ResizeObserver === 'undefined') return () => {};
  const observer = new ResizeObserver(() => {
    if (target.isConnected) land();
    else stop();
  });
  const timer = setTimeout(() => stop(), HOLD_MS);
  const stop = () => {
    clearTimeout(timer);
    observer.disconnect();
    for (const move of READER_MOVES) page.removeEventListener(move, stop, true);
  };
  for (const move of READER_MOVES)
    page.addEventListener(move, stop, { capture: true, passive: true });
  observer.observe(content);
  return stop;
}
