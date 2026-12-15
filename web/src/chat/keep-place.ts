const HOLD_MS = 3000;
const STEADY_FRAMES = 8;

export function keepPlace({
  element,
  screenTop,
  find,
  estimate,
}: {
  element: HTMLElement;
  screenTop: number;
  find: () => HTMLElement | null | undefined;
  estimate: () => number | undefined;
}): () => void {
  const until = performance.now() + HOLD_MS;
  let steady = 0;
  let frame = 0;
  const correct = () => {
    const node = find();
    if (node) {
      const delta =
        node.getBoundingClientRect().top - element.getBoundingClientRect().top - screenTop;
      if (Math.abs(delta) >= 1) {
        element.scrollTop += delta;
        steady = 0;
      } else steady++;
    } else {
      const top = estimate();
      if (top !== undefined) element.scrollTop = top;
      steady = 0;
    }
    if (performance.now() < until && steady < STEADY_FRAMES) frame = requestAnimationFrame(correct);
  };
  frame = requestAnimationFrame(correct);
  return () => cancelAnimationFrame(frame);
}
