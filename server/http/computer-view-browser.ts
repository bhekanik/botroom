export function runViewerFrame(
  workerSource: string,
  runClient: (worker: new () => Worker) => void,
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
    const relay = port;

    class ViewerWorker extends Worker {
      constructor() {
        const blob = new Blob([workerSource], { type: 'text/javascript' });
        const url = URL.createObjectURL(blob);
        try {
          super(url);
        } finally {
          URL.revokeObjectURL(url);
        }
        this.postMessage(null, [relay]);
      }
    }

    runClient(ViewerWorker);
  };
  window.addEventListener('message', receive);
  window.parent.postMessage({ key, job, mode }, location.origin);
}
