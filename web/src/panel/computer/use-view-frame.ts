import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { bindViewSocket, type ViewMode, type ViewSocketEvent } from './view-socket';

export type ViewStreamState =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'connecting' }
  | { kind: 'live' }
  | { kind: 'reconnecting'; reason: string }
  | { kind: 'busy'; reason: string }
  | { kind: 'ended'; reason: string }
  | { kind: 'error'; reason: string };

type Attempt = { id: string; take: boolean; retries: number };

function newAttempt(take = false, retries = 0): Attempt {
  return { id: crypto.randomUUID(), take, retries };
}

export function useViewFrame(
  chatId: string,
  job: string,
  mode: ViewMode,
  enabled = true,
  initialTake = false,
) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [attempt, setAttempt] = useState<Attempt>(() => newAttempt(initialTake, 0));
  const [stream, setStream] = useState<ViewStreamState>({ kind: 'loading' });
  const path = `/api/v1/chats/${encodeURIComponent(chatId)}/bot-computer/view/`;

  const reconnect = useCallback((take = false) => {
    setStream({ kind: 'loading' });
    setAttempt(newAttempt(take, 0));
  }, []);

  const onFrameLoad = useCallback(() => {
    setStream((prev) => (prev.kind === 'loading' ? { kind: 'ready' } : prev));
  }, []);

  useLayoutEffect(() => {
    if (!enabled) return;
    let dispose: (() => void) | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const handleEvent = (event: ViewSocketEvent) => {
      if (event.type === 'connecting') {
        setStream({ kind: 'connecting' });
        return;
      }
      if (event.type === 'open') {
        setStream({ kind: 'live' });
        return;
      }
      const { code, reason } = event;
      if (code === 4409) {
        setStream({
          kind: 'busy',
          reason: reason || 'Another tab or device has this screen open.',
        });
        return;
      }
      if (code === 4403) {
        setStream({ kind: 'error', reason: reason || 'Sign in again to view this computer.' });
        return;
      }
      if (code === 4410) {
        setStream({ kind: 'ended', reason: reason || 'The live screen ended.' });
        return;
      }
      if (code === 1000 || code === 1001) {
        setStream({ kind: 'ended', reason: reason || 'The live screen closed.' });
        return;
      }
      if (attempt.retries < 1) {
        setStream({
          kind: 'reconnecting',
          reason: reason || 'Connection interrupted. Reconnecting…',
        });
        retryTimer = setTimeout(() => {
          setAttempt(newAttempt(attempt.take, attempt.retries + 1));
        }, 1200);
        return;
      }
      setStream({
        kind: 'error',
        reason: reason || 'The live screen disconnected. Reconnect to try again.',
      });
    };

    const ready = ({ data, origin, source }: MessageEvent) => {
      if (origin !== 'null' || source !== frame.current?.contentWindow) return;
      if (data?.key !== attempt.id || data?.job !== job || data?.mode !== mode) return;
      const target = frame.current?.contentWindow;
      if (!target) return;
      dispose?.();
      const { port1, port2 } = new MessageChannel();
      dispose = bindViewSocket({
        broker: port1,
        path,
        job,
        mode,
        take: attempt.take,
        onEvent: handleEvent,
      });
      target.postMessage(attempt.id, '*', [port2]);
    };
    window.addEventListener('message', ready);
    return () => {
      clearTimeout(retryTimer);
      window.removeEventListener('message', ready);
      dispose?.();
    };
  }, [attempt, enabled, job, mode, path]);

  return {
    frame,
    frameKey: attempt.id,
    src: `${path}#${attempt.id}`,
    stream,
    reconnect,
    onFrameLoad,
  };
}
