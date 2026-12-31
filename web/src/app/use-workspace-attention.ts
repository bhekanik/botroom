import { useCallback, useEffect, useMemo } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { WorkspaceState } from '@/data';
import { linuxApp } from '@/lib';
import { useAttentionNotifications, useRenewPush } from '@/notifications';

export function useWorkspaceAttention(state: WorkspaceState | undefined, settled: boolean) {
  const navigate = useNavigate();
  const onOpen = useCallback((href: string) => void navigate({ href }), [navigate]);
  const meta = useMemo(
    () => (state ? { bots: state.bots, chats: state.chats, onOpen } : undefined),
    [state, onOpen],
  );
  useAttentionNotifications(state?.attention, settled, meta);
  useRenewPush();
  const count = state?.attention?.count ?? 0;
  useEffect(() => {
    document.title = count ? `(${count}) Botroom` : 'Botroom';
    linuxApp()?.setWaiting(count);
    const nav = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (count > 0 && typeof nav.setAppBadge === 'function') {
      void nav.setAppBadge(count).catch(() => {});
    } else if (count === 0 && typeof nav.clearAppBadge === 'function') {
      void nav.clearAppBadge().catch(() => {});
    }
  }, [count]);
  useEffect(() => () => linuxApp()?.setWaiting(0), []);
}
