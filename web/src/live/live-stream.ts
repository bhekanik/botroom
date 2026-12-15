import type { LiveStatus } from './live-status';

export const BACKOFF_MS = [1000, 2000, 5000, 10_000] as const;

export type StreamProbe = 'reachable' | 'signed-out' | 'unreachable';

export type LiveStreamState = {
  status: LiveStatus;
  retryAt: number | null;
  offline: boolean;
  catchingUp: boolean;
  generation: number;
  hasStream: boolean;
  attempt: number;
  opened: boolean;
  dropped: boolean;
};
export const initialLiveStream = (offline: boolean): LiveStreamState => ({
  status: 'connecting',
  retryAt: null,
  offline,
  catchingUp: false,
  generation: 0,
  hasStream: false,
  attempt: 0,
  opened: false,
  dropped: false,
});

export type LiveStreamEvent =
  | {
      type:
        | 'start'
        | 'disable'
        | 'unsupported'
        | 'connect'
        | 'retryNow'
        | 'reconnect'
        | 'offline'
        | 'online';
    }
  | { type: 'opened' | 'errored' | 'snapshot'; generation: number }
  | { type: 'probed'; outcome: StreamProbe; now: number };

export type LiveStreamEffect =
  | { type: 'openStream'; generation: number }
  | { type: 'closeStream' }
  | { type: 'probe' }
  | { type: 'clearTimer' }
  | { type: 'signedOut' }
  | { type: 'schedule'; delayMs: number }
  | { type: 'refresh'; generation: number; hold: boolean };

export type LiveStreamOutcome =
  | { disposition: 'applied'; state: LiveStreamState; effects: LiveStreamEffect[] }
  | {
      disposition: 'ignored';
      reason: 'stale_stream' | 'stream_exists' | 'stream_open';
      state: LiveStreamState;
      effects: [];
    };

const applied = (state: LiveStreamState, effects: LiveStreamEffect[] = []): LiveStreamOutcome => ({
  disposition: 'applied',
  state,
  effects,
});
const ignored = (
  state: LiveStreamState,
  reason: Extract<LiveStreamOutcome, { disposition: 'ignored' }>['reason'],
): LiveStreamOutcome => ({ disposition: 'ignored', reason, state, effects: [] });
const open = (state: LiveStreamState, effects: LiveStreamEffect[]): LiveStreamOutcome => {
  const generation = state.generation + 1;
  return applied({ ...state, retryAt: null, generation, hasStream: true }, [
    ...effects,
    { type: 'clearTimer' },
    { type: 'openStream', generation },
  ]);
};

export function reduceLiveStream(
  state: LiveStreamState,
  event: LiveStreamEvent,
): LiveStreamOutcome {
  switch (event.type) {
    case 'start':
      return applied({ ...state, hasStream: false, attempt: 0, opened: false, dropped: false });
    case 'disable':
      return applied({ ...state, status: 'connecting', retryAt: null, catchingUp: false });
    case 'unsupported':
      return applied({ ...state, status: 'down' });
    case 'offline':
      return applied({ ...state, offline: true });
    case 'online':
      return applied({ ...state, offline: false });
    case 'connect':
      return state.hasStream ? ignored(state, 'stream_exists') : open(state, []);
    case 'retryNow':
      return state.hasStream ? ignored(state, 'stream_exists') : open(state, []);
    case 'reconnect':
      return open(
        { ...state, dropped: state.dropped || state.opened, hasStream: false },
        state.hasStream ? [{ type: 'closeStream' }] : [],
      );
    case 'opened': {
      if (!state.hasStream || event.generation !== state.generation)
        return ignored(state, 'stale_stream');
      const hold = state.dropped;
      return applied(
        {
          ...state,
          attempt: 0,
          opened: true,
          dropped: false,
          catchingUp: hold || state.catchingUp,
          status: 'live',
        },
        [{ type: 'refresh', generation: event.generation, hold }],
      );
    }
    case 'errored':
      if (!state.hasStream || event.generation !== state.generation)
        return ignored(state, 'stale_stream');
      return applied(
        {
          ...state,
          hasStream: false,
          dropped: state.dropped || state.opened,
          status: state.opened ? 'down' : state.status,
        },
        [{ type: 'probe' }],
      );
    case 'snapshot':
      if (!state.hasStream || event.generation !== state.generation)
        return ignored(state, 'stale_stream');
      return applied({ ...state, catchingUp: false });
    case 'probed': {
      if (state.hasStream) return ignored(state, 'stream_open');
      if (event.outcome === 'signed-out')
        return applied({ ...state, status: 'connecting' }, [{ type: 'signedOut' }]);
      const delayMs = BACKOFF_MS[Math.min(state.attempt, BACKOFF_MS.length - 1)]!;
      return applied(
        { ...state, status: 'down', attempt: state.attempt + 1, retryAt: event.now + delayMs },
        [{ type: 'schedule', delayMs }],
      );
    }
  }
}
