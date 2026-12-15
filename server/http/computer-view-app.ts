export function runViewerApp(
  workerSource: string,
  runClient: (worker: new () => Worker) => void,
  job: string,
  mode: string,
) {
  type Bridge = { postMessage(body: unknown): void };
  const host = window as unknown as {
    webkit?: { messageHandlers?: { botroomView?: Bridge } };
    __botroomView?: unknown;
  };
  const bridge = host.webkit?.messageHandlers?.botroomView;
  if (window.parent !== window || !bridge || !job || !mode) return;

  const toBase64 = (buffer: ArrayBuffer) => {
    const bytes = new Uint8Array(buffer);
    let text = '';
    for (let at = 0; at < bytes.length; at += 0x8000)
      text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return btoa(text);
  };
  const fromBase64 = (text: string) => {
    const raw = atob(text);
    const bytes = new Uint8Array(raw.length);
    for (let at = 0; at < raw.length; at++) bytes[at] = raw.charCodeAt(at);
    return bytes.buffer;
  };

  const { port1: broker, port2: relay } = new MessageChannel();
  let current: MessagePort | null = null;
  broker.onmessage = (event: MessageEvent) => {
    const port = event.ports[0];
    if (event.data !== 'connect' || !port) return;
    if (current) {
      port.postMessage({ type: 'close' });
      port.close();
      return;
    }
    current = port;
    port.onmessage = ({ data }: MessageEvent) => {
      if (port !== current) return;
      if (data?.type === 'received') bridge.postMessage({ type: 'received', bytes: data.bytes });
      else if (data?.type === 'close') bridge.postMessage({ type: 'close' });
      else if (data?.type === 'send' && typeof data.data === 'string')
        bridge.postMessage({ type: 'text', data: data.data });
      else if (data?.type === 'send' && data.data instanceof ArrayBuffer)
        bridge.postMessage({ type: 'binary', data: toBase64(data.data) });
    };
    bridge.postMessage({ type: 'connect' });
  };

  host.__botroomView = Object.freeze({
    open() {
      current?.postMessage({ type: 'open' });
    },
    text(data: string, bytes: number) {
      current?.postMessage({ type: 'message', data, bytes });
    },
    binary(data: string, bytes: number) {
      const buffer = fromBase64(data);
      current?.postMessage({ type: 'message', data: buffer, bytes }, [buffer]);
    },
    close() {
      const port = current;
      current = null;
      port?.postMessage({ type: 'close' });
      port?.close();
    },
  });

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
}
