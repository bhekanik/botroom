import type { viewerWorker } from './computer-view-worker.ts';

export function runViewerFrame(
  makeWorker: typeof viewerWorker,
  runWorker: Parameters<typeof viewerWorker>[1],
  runClient: (worker: ReturnType<typeof viewerWorker>) => void,
  job: string,
  mode: string,
) {
  const key = location.hash.slice(1);
  if (window.parent === window || !key) return;

  const receive = (event: MessageEvent) => {
    const port = event.ports[0];
    if (
      event.source !== window.parent ||
      event.origin !== location.origin ||
      event.data !== key ||
      !port
    )
      return;
    window.removeEventListener('message', receive);
    runClient(makeWorker(port, runWorker));
  };
  window.addEventListener('message', receive);
  window.parent.postMessage({ key, job, mode }, location.origin);
}
