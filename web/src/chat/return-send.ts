import { prefersReducedMotion } from '@/decision-cards';

export const returnTiming = { duration: 160, easing: 'cubic-bezier(0.36, 0, 0.24, 1)' };

export function returnSend(id: string | number) {
  if (!globalThis.document || document.hidden) return;
  const message = [...document.querySelectorAll<HTMLElement>('[data-pending-message]')].find(
    (row) => row.dataset.pendingMessage === String(id),
  );
  const view = message?.closest<HTMLElement>('#transcript, #group-transcript');
  const bubble = message?.firstElementChild;
  if (!message || !view || !(bubble instanceof HTMLElement) || !bubble.animate) return;
  const clip = view.getBoundingClientRect();
  const rect = bubble.getBoundingClientRect();
  if (rect.top < clip.top || rect.bottom > clip.bottom || !rect.height) return;
  const distance = clip.bottom - rect.top;
  const layer = document.createElement('div');
  layer.inert = true;
  layer.setAttribute('aria-hidden', 'true');
  layer.dataset.returning = '';
  Object.assign(layer.style, {
    position: 'fixed',
    pointerEvents: 'none',
    overflow: 'clip',
    top: rect.top + 'px',
    left: rect.left + 'px',
    width: rect.width + 'px',
    height: distance + 'px',
  });
  const copy = bubble.cloneNode(true);
  if (!(copy instanceof HTMLElement)) return;
  copy.style.maxWidth = 'none';
  layer.append(copy);
  view.append(layer);
  const reduced = prefersReducedMotion();
  const opacity = getComputedStyle(message).opacity;
  const clear = () => layer.remove();
  try {
    const exit = copy.animate(
      reduced
        ? [{ opacity }, { opacity: 0 }]
        : [
            { opacity, transform: 'none' },
            { opacity: 0, offset: 0.8 },
            { opacity: 0, transform: 'translateY(' + distance + 'px)' },
          ],
      {
        ...(reduced ? { duration: 80, easing: 'linear' } : returnTiming),
        fill: 'forwards',
      },
    );
    void exit.finished.then(clear, clear);
  } catch {
    clear();
  }
}
