import { WebSocket } from 'ws';
import type { WebSocketServer } from 'ws';

export type WorkerPingOptions = { intervalMs?: number; log?: (message: string) => void };

const WORKER_PING_INTERVAL_MS = 15_000;

function decideWorkerPing({
  tracked,
  open,
  answered,
}: {
  tracked: boolean;
  open: boolean;
  answered: boolean;
}): 'skip' | 'ping' | 'terminate' {
  if (!tracked || !open) return 'skip';
  return answered ? 'ping' : 'terminate';
}

export function watchWorkerLiveness(
  workers: WebSocketServer,
  { intervalMs = WORKER_PING_INTERVAL_MS, log = console.error }: WorkerPingOptions = {},
) {
  const watched = new WeakMap<WebSocket, { workerId: string; answered: boolean }>();
  const sweep = () => {
    for (const ws of workers.clients) {
      const state = watched.get(ws);
      const step = decideWorkerPing({
        tracked: !!state,
        open: ws.readyState === WebSocket.OPEN,
        answered: !!state?.answered,
      });
      if (step === 'skip') continue;
      if (step === 'terminate') {
        log(
          `Worker ${state!.workerId} did not answer a ping within ${intervalMs / 1000} s. Closing its connection.`,
        );
        ws.terminate();
        continue;
      }
      state!.answered = false;
      ws.ping();
    }
  };
  const timer = setInterval(() => setImmediate(sweep), intervalMs);
  timer.unref();
  return {
    track(ws: WebSocket, workerId: string) {
      const state = { workerId, answered: true };
      watched.set(ws, state);
      const answer = () => {
        state.answered = true;
      };
      ws.on('pong', answer);
      ws.on('message', answer);
    },
    stop() {
      clearInterval(timer);
    },
  };
}

export const WORKER_CLOSE_TIMEOUT_MS = 2000;
