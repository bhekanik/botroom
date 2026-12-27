const maxMessageBytes = 8 * 1024 * 1024;
const maxPendingBytes = 64 * 1024 * 1024;
const encoder = new TextEncoder();

type FrameMessage =
  | { type: 'send'; data: unknown }
  | { type: 'received'; bytes: number }
  | { type: 'close' };

export type ViewMode = 'watch' | 'control';

export type ViewSocketEvent =
  | { type: 'connecting' }
  | { type: 'open' }
  | { type: 'close'; code: number; reason: string };

export function bindViewSocket({
  broker,
  path,
  job,
  mode,
  take = false,
  onEvent,
}: {
  broker: MessagePort;
  path: string;
  job: string;
  mode: ViewMode;
  take?: boolean;
  onEvent?: (event: ViewSocketEvent) => void;
}) {
  const params = new URLSearchParams({ jobId: job, mode, ...(take ? { take: '1' } : {}) });
  let close: (() => void) | undefined;
  broker.onmessage = (event: MessageEvent) => {
    const port = event.ports[0];
    if (event.data !== 'connect' || !port) return;
    if (close) {
      port.postMessage({ type: 'close' });
      port.close();
      return;
    }
    onEvent?.({ type: 'connecting' });
    close = connect(
      port,
      `${path}ws?${params}`,
      () => {
        close = undefined;
      },
      onEvent,
    );
  };
  return () => {
    broker.close();
    close?.();
  };
}

function messageBytes(value: string | ArrayBuffer) {
  return value instanceof ArrayBuffer ? value.byteLength : encoder.encode(value).byteLength;
}

function connect(
  port: MessagePort,
  url: string,
  ended: () => void,
  onEvent?: (event: ViewSocketEvent) => void,
) {
  const socket = new WebSocket(url);
  socket.binaryType = 'arraybuffer';
  let pendingBytes = 0;
  let intentional = false;

  socket.onopen = () => {
    onEvent?.({ type: 'open' });
    port.postMessage({ type: 'open' });
  };
  socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
    const bytes = messageBytes(data);
    pendingBytes += bytes;
    if (pendingBytes > maxPendingBytes) {
      socket.close(4429, 'The viewer fell behind.');
      return;
    }
    port.postMessage({ type: 'message', data, bytes }, data instanceof ArrayBuffer ? [data] : []);
  };
  socket.onclose = (event: CloseEvent) => {
    port.postMessage({ type: 'close' });
    port.close();
    ended();
    if (!intentional) onEvent?.({ type: 'close', code: event.code, reason: event.reason || '' });
  };
  port.onmessage = ({ data }: MessageEvent<FrameMessage | null>) => {
    if (data?.type === 'received') {
      if (Number.isSafeInteger(data.bytes) && data.bytes >= 0 && data.bytes <= pendingBytes)
        pendingBytes -= data.bytes;
      return;
    }
    if (data?.type === 'close') {
      intentional = true;
      socket.close();
      return;
    }
    if (data?.type === 'send' && socket.readyState === WebSocket.OPEN) sendInput(socket, data.data);
  };
  return () => {
    intentional = true;
    port.close();
    socket.close();
  };
}

function sendInput(socket: WebSocket, data: unknown) {
  if (typeof data !== 'string' && !(data instanceof ArrayBuffer)) return;
  const bytes = messageBytes(data);
  if (bytes <= maxMessageBytes && socket.bufferedAmount + bytes <= maxPendingBytes)
    socket.send(data);
  else socket.close(4429, 'The viewer sent too much input.');
}
