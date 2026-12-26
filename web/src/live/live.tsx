import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { openLiveConnection } from './live-connection';
import {
  connectionNotice,
  ConnectionNoticeOwner,
  LiveContext,
  type LiveValue,
} from './live-status';
import {
  BACKOFF_MS,
  initialLiveStream,
  reduceLiveStream,
  type LiveStreamEffect,
  type LiveStreamEvent,
  type LiveStreamState,
} from './live-stream';
import { Button } from '@/components/ui/button';

export { BACKOFF_MS };

const viewOf = ({ status, retryAt, offline, catchingUp }: LiveStreamState) => ({
  status,
  retryAt,
  offline,
  catchingUp,
});
const sameView = (a: ReturnType<typeof viewOf>, b: ReturnType<typeof viewOf>) =>
  a.status === b.status &&
  a.retryAt === b.retryAt &&
  a.offline === b.offline &&
  a.catchingUp === b.catchingUp;

export function LiveProvider({
  enabled,
  onSignedOut,
  url = '/api/v1/events',
  children,
}: {
  enabled: boolean;
  onSignedOut: () => void;
  url?: string;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const [initial] = useState(() =>
    initialLiveStream(typeof navigator !== 'undefined' && navigator.onLine === false),
  );
  const machine = useRef(initial);
  const [view, setView] = useState(() => viewOf(initial));
  const commit = useCallback((event: LiveStreamEvent): LiveStreamEffect[] => {
    const outcome = reduceLiveStream(machine.current, event);
    machine.current = outcome.state;
    const next = viewOf(outcome.state);
    setView((current) => (sameView(current, next) ? current : next));
    return outcome.effects;
  }, []);
  const [owned, setOwned] = useState(false);
  const retry = useRef<() => void>(() => {});
  const reconnect = useRef<() => void>(() => {});
  const signedOut = useRef(onSignedOut);
  useEffect(() => {
    signedOut.current = onSignedOut;
  }, [onSignedOut]);

  useEffect(() => {
    if (!enabled) {
      commit({ type: 'disable' });
      return;
    }
    if (typeof EventSource === 'undefined') {
      commit({ type: 'unsupported' });
      return;
    }
    const session = openLiveConnection(url, client, commit, () => signedOut.current());
    retry.current = session.retry;
    reconnect.current = session.reconnect;
    return () => {
      session.close();
      retry.current = () => {};
      reconnect.current = () => {};
    };
  }, [enabled, url, client, commit]);

  useEffect(() => {
    const goOffline = () => {
      commit({ type: 'offline' });
    };
    const goOnline = () => {
      commit({ type: 'online' });
      reconnect.current();
    };
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, [commit]);

  const { status, retryAt, offline, catchingUp } = view;
  const value = useMemo<LiveValue>(
    () => ({ status, retryAt, retryNow: () => retry.current(), offline, catchingUp }),
    [status, retryAt, offline, catchingUp],
  );
  return (
    <LiveContext.Provider value={value}>
      <ConnectionNoticeOwner.Provider value={setOwned}>{children}</ConnectionNoticeOwner.Provider>
      <ConnectionBar value={value} owned={owned} />
    </LiveContext.Provider>
  );
}

function ConnectionBar({ value, owned }: { value: LiveValue; owned: boolean }) {
  const { status, retryAt, retryNow, offline, catchingUp } = value;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (status !== 'down') return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [status, retryAt]);
  const seconds = retryAt ? Math.max(0, Math.ceil((retryAt - now) / 1000)) : 0;
  const notice = owned ? null : connectionNotice(status, offline, seconds, catchingUp);
  return (
    <div
      role="status"
      aria-live="polite"
      data-live={status}
      data-offline={offline || undefined}
      className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+72px)] z-[65] flex justify-center px-4 md:pl-[288px]"
    >
      {notice && (
        <p
          data-connection-bar
          className={
            'pointer-events-auto flex h-8 items-center gap-2 rounded-full border border-border bg-card pl-3.5 text-sm text-foreground shadow-float animate-rise ' +
            (notice.retry ? 'pr-1' : 'pr-3.5')
          }
        >
          <span>{notice.text}</span>
          {notice.seconds !== null && (
            <span className="tabular text-muted-foreground">{notice.seconds}s</span>
          )}
          {notice.retry && (
            <Button onClick={retryNow} variant="ghost" size="xs" className="rounded-full text-sm">
              Retry now
            </Button>
          )}
        </p>
      )}
    </div>
  );
}
