export const tooltipEscapes = new WeakSet<KeyboardEvent>();

let waitingForPointer = false;

function resumeHoverTips() {
  waitingForPointer = false;
}

export function pauseHoverTipsUntilMove() {
  waitingForPointer = true;
  document.addEventListener('pointermove', resumeHoverTips, { capture: true, once: true });
}

export function hideTooltip(reason: string) {
  return (
    document.body.hasAttribute('data-panel-moving') ||
    (reason === 'trigger-hover' && waitingForPointer)
  );
}
