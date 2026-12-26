import { createContext, useContext, useEffect } from 'react';

export type LiveStatus = 'connecting' | 'live' | 'down';
export type LiveValue = {
  status: LiveStatus;
  retryAt: number | null;
  retryNow: () => void;
  offline: boolean;
  catchingUp: boolean;
};

export const LiveContext = createContext<LiveValue>({
  status: 'connecting',
  retryAt: null,
  retryNow: () => {},
  offline: false,
  catchingUp: false,
});
export const useLive = () => useContext(LiveContext);

export function connectionNotice(
  status: LiveStatus,
  offline: boolean,
  seconds: number,
  catchingUp = false,
): { text: string; seconds: number | null; retry: boolean } | null {
  if (offline)
    return {
      text: 'You’re offline. Botroom reconnects when you’re back.',
      seconds: null,
      retry: false,
    };
  if (status === 'down')
    return { text: 'Reconnecting…', seconds: seconds > 0 ? seconds : null, retry: true };
  if (catchingUp) return { text: 'Updating…', seconds: null, retry: false };
  return null;
}

export const ConnectionNoticeOwner = createContext<(owned: boolean) => void>(() => {});

export function useOwnConnectionNotice() {
  const own = useContext(ConnectionNoticeOwner);
  useEffect(() => {
    own(true);
    return () => own(false);
  }, [own]);
}
