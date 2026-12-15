const maxMessageBytes = 8 * 1024 * 1024;
const maxPendingBytes = 64 * 1024 * 1024;
const encoder = new TextEncoder();

type FrameMessage =
  | { type: 'send'; data: unknown }
  | { type: 'received'; bytes: number }
  | { type: 'close' };

export type ViewMode = 'watch' | 'control';

export function bindViewSocket({
  broker,
  path,
  job,
  mode,
}: {
  broker: MessagePort;
  path: string;
  job: string;
  mode: ViewMode;
}) {
  const params = new URLSearchParams({ jobId: job, mode });
  let close: (() => void) | undefined;
  broker.onmessage = (event: MessageEvent) => {
    const port = event.ports[0];
    if (event.data !== 'connect' || !port) return;
    if (close) {
      port.postMessage({ type: 'close' });
      port.close();
      return;
    }
    close = connect(port, `${path}ws?${params}`, () => {
      close = undefined;
    });
  };
  return () => {
    broker.close();
    close?.();
  };
}

function messageBytes(value: string | ArrayBuffer) {
  return value instanceof ArrayBuffer ? value.byteLength : encoder.encode(value).byteLength;
}

function connect(port: MessagePort, url: string, ended: () => void) {
  const socket = new WebSocket(url);
  socket.binaryType = 'arraybuffer';
  let pendingBytes = 0;

  socket.onopen = () => port.postMessage({ type: 'open' });
  socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
    const bytes = messageBytes(data);
    pendingBytes += bytes;
    if (pendingBytes > maxPendingBytes) {
      socket.close(4409, 'The viewer fell behind.');
      return;
    }
    port.postMessage({ type: 'message', data, bytes }, data instanceof ArrayBuffer ? [data] : []);
  };
  socket.onclose = () => {
    port.postMessage({ type: 'close' });
    port.close();
    ended();
  };
  port.onmessage = ({ data }: MessageEvent<FrameMessage | null>) => {
    if (data?.type === 'received') {
      if (Number.isSafeInteger(data.bytes) && data.bytes >= 0 && data.bytes <= pendingBytes)
        pendingBytes -= data.bytes;
      return;
    }
    if (data?.type === 'close') {
      socket.close();
      return;
    }
    if (data?.type === 'send' && socket.readyState === WebSocket.OPEN) sendInput(socket, data.data);
  };
  return () => {
    port.close();
    socket.close();
  };
}

function sendInput(socket: WebSocket, data: unknown) {
  if (typeof data !== 'string' && !(data instanceof ArrayBuffer)) return;
  const bytes = messageBytes(data);
  if (bytes <= maxMessageBytes && socket.bufferedAmount + bytes <= maxPendingBytes)
    socket.send(data);
  else socket.close(4409, 'The viewer sent too much input.');
}
