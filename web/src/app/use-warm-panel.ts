import { useEffect, useLayoutEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { WorkspaceState } from '@/data';
import { useLive } from '@/live';
import { panelSkillsQuery, prefetchPanel, preloadPanel } from '@/panel';
import { warmTargets } from './use-warm-desks';

const AFTER_MS = 300;
const PANEL_SKILL_TARGETS = 6;

const botOf = (state: WorkspaceState | undefined, chatId: string | null) =>
  (chatId && state?.chats.find((chat) => chat.id === chatId)?.botId) || null;

export function useWarmPanel(
  state: WorkspaceState | undefined,
  settled: boolean,
  current: string | null,
  panelOpen: boolean,
) {
  const client = useQueryClient();
  const live = useLive().status === 'live';
  const latest = useRef({ state, current });
  useLayoutEffect(() => {
    latest.current = { state, current };
  });
  const botId = botOf(state, current);
  useEffect(() => {
    if (!settled || !live || !botId || !current) return;
    void preloadPanel();
    const timer = setTimeout(
      () => void prefetchPanel(client, botId, current).catch(() => {}),
      AFTER_MS,
    );
    return () => clearTimeout(timer);
  }, [settled, live, botId, current, client]);
  useEffect(() => {
    if (!panelOpen || !settled || !live) return;
    let stopped = false;
    const timer = setTimeout(() => {
      const { state: now, current: open } = latest.current;
      if (!now) return;
      const queue = warmTargets(now, open, PANEL_SKILL_TARGETS);
      const next = (): Promise<void> => {
        const chatId = queue.shift();
        const target = botOf(now, chatId ?? null);
        if (stopped || !chatId) return Promise.resolve();
        return (target ? client.prefetchQuery(panelSkillsQuery(target, chatId)) : Promise.resolve())
          .catch(() => {})
          .then(next);
      };
      void next();
    }, AFTER_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [panelOpen, settled, live, client]);
}
