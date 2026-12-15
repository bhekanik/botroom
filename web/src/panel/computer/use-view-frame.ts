import { useLayoutEffect, useRef, useState } from 'react';
import { bindViewSocket, type ViewMode } from './view-socket';

export function useViewFrame(chatId: string, job: string, mode: ViewMode) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [key] = useState(() => crypto.randomUUID());
  const path = `/api/v1/chats/${encodeURIComponent(chatId)}/bot-computer/view/`;
  useLayoutEffect(() => {
    let dispose: (() => void) | undefined;
    const ready = ({ data, origin, source }: MessageEvent) => {
      if (origin !== 'null' || source !== frame.current?.contentWindow) return;
      if (data?.key !== key || data?.job !== job || data?.mode !== mode) return;
      const target = frame.current?.contentWindow;
      if (!target) return;
      dispose?.();
      const { port1, port2 } = new MessageChannel();
      dispose = bindViewSocket({ broker: port1, path, job, mode });
      target.postMessage(key, '*', [port2]);
    };
    window.addEventListener('message', ready);
    return () => {
      window.removeEventListener('message', ready);
      dispose?.();
    };
  }, [job, key, mode, path]);
  return { frame, src: `${path}#${key}` };
}
