import { useEffect, useLayoutEffect, useRef } from 'react';
import { frameMessage, type FrameMessage } from './html-card-frame';

export function useFrameMessages(
  frame: React.RefObject<HTMLIFrameElement | null>,
  active: boolean,
  onMessage: (message: FrameMessage) => void,
) {
  const handler = useRef(onMessage);
  useLayoutEffect(() => {
    handler.current = onMessage;
  });
  useEffect(() => {
    if (!active) return;
    const listen = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const message = frameMessage(event.data);
      if (message) handler.current(message);
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, [frame, active]);
}
