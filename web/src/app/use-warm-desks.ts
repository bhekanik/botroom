import { useEffect, useLayoutEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { conversationOf, stateKey, type WorkspaceState } from '@/data';
import { useLive, useWarmConversation } from '@/live';
import { rosterBots } from '@/sharing';

const WARM_DESKS = 24;
const AFTER_MS = 300;

export function warmTargets(
  state: Pick<WorkspaceState, 'bots' | 'chats'>,
  current: string | null,
  limit = WARM_DESKS,
): string[] {
  const ids: string[] = [];
  for (const bot of rosterBots(state)) {
    if (bot.access?.limited) continue;
    const desk = conversationOf(state, bot.id);
    if (desk && desk.id !== current) ids.push(desk.id);
    if (ids.length === limit) break;
  }
  return ids;
}

export function useWarmDesks(
  state: WorkspaceState | undefined,
  settled: boolean,
  current: string | null,
) {
  const client = useQueryClient();
  const warm = useWarmConversation();
  const live = useLive().status === 'live';
  const latest = useRef({ state, current, warm });
  useLayoutEffect(() => {
    latest.current = { state, current, warm };
  });
  const desks = state ? warmTargets(state, null).join() : '';
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!settled || !live || !desks) return;
    for (const id of desks.split(',')) client.setQueryDefaults(stateKey(id), { gcTime: Infinity });
    const timer = setTimeout(() => {
      const { state: now, current: open } = latest.current;
      if (!now) return;
      void warmTargets(now, open).reduce<Promise<void>>(
        (previous, id) =>
          previous
            .then(() => (mounted.current ? latest.current.warm(id) : undefined))
            .catch(() => {}),
        Promise.resolve(),
      );
    }, AFTER_MS);
    return () => clearTimeout(timer);
  }, [settled, live, desks, client]);
}
