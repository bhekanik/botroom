import type { QueryClient } from '@tanstack/react-query';
import { applyLiveEvent, LIVE_EVENT_TYPES } from './live-events';
import { catchUpHeldChats } from './held-chats';
import { refreshAfterFirstOpen } from './open-refresh';
import type { LiveStreamEffect, LiveStreamEvent, StreamProbe } from './live-stream';

async function probe(url: string, signal: AbortSignal): Promise<StreamProbe> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'text/event-stream' },
      signal: controller.signal,
    });
    return response.status === 401 ? 'signed-out' : 'reachable';
  } catch {
    return 'unreachable';
  } finally {
    controller.abort();
    signal.removeEventListener('abort', abort);
  }
}

export function openLiveConnection(
  url: string,
  client: QueryClient,
  commit: (event: LiveStreamEvent) => LiveStreamEffect[],
  onSignedOut: () => void,
) {
  const stop = new AbortController();
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const send = (event: LiveStreamEvent) => {
    if (!stop.signal.aborted) perform(commit(event));
  };
  const perform = (effects: LiveStreamEffect[]) => {
    for (const effect of effects) {
      if (effect.type === 'clearTimer') clearTimeout(timer);
      else if (effect.type === 'closeStream') {
        source?.close();
        source = null;
      } else if (effect.type === 'openStream') {
        const { generation } = effect;
        const current = new EventSource(url);
        source = current;
        current.onopen = () => send({ type: 'opened', generation });
        for (const type of LIVE_EVENT_TYPES)
          current.addEventListener(type, (event) =>
            applyLiveEvent(client, type, (event as MessageEvent).data),
          );
        current.onerror = () => {
          current.close();
          send({ type: 'errored', generation });
        };
      } else if (effect.type === 'refresh') {
        const refreshed = effect.hold
          ? client.invalidateQueries()
          : refreshAfterFirstOpen(client, stop.signal);
        if (effect.hold)
          void refreshed.finally(() => send({ type: 'snapshot', generation: effect.generation }));
        void refreshed.then(() => catchUpHeldChats(client, stop.signal));
      } else if (effect.type === 'probe') {
        void probe(url, stop.signal).then((outcome) =>
          send({ type: 'probed', outcome, now: Date.now() }),
        );
      } else if (effect.type === 'schedule')
        timer = setTimeout(() => send({ type: 'connect' }), effect.delayMs);
      else onSignedOut();
    }
  };

  commit({ type: 'start' });
  send({ type: 'connect' });
  return {
    retry: () => send({ type: 'retryNow' }),
    reconnect: () => send({ type: 'reconnect' }),
    close() {
      stop.abort();
      clearTimeout(timer);
      source?.close();
      source = null;
    },
  };
}
