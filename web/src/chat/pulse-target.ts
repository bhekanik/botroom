const PULSE_MS = 700;
const active = new WeakMap<HTMLElement, () => void>();

export function pulseTarget(target: HTMLElement): () => void {
  active.get(target)?.();
  target.classList.add('animate-pulse-bot');
  const stop = () => {
    if (active.get(target) !== stop) return;
    clearTimeout(timer);
    target.classList.remove('animate-pulse-bot');
    active.delete(target);
  };
  const timer = setTimeout(stop, PULSE_MS);
  active.set(target, stop);
  return stop;
}
