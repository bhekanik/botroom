import { useEffect, useLayoutEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { loadConversation } from '@/chat';
import { conversationOf, stateKey, type WorkspaceState } from '@/data';
import { useLive, useWarmConversation } from '@/live';
import { rosterBots } from '@/sharing';

const WARM_DESKS = 24;
const AFTER_MS = 300;
const CONCURRENCY = 4;

function attentionChatIds(state: Pick<WorkspaceState, 'attention'>): Set<string> {
  const urgent = new Set<string>();
  for (const chat of state.attention?.chats ?? [])
    if (chat.unread > 0 || chat.actionable > 0 || chat.pending > 0) urgent.add(chat.chatId);
  return urgent;
}

export function warmTargets(
  state: Pick<WorkspaceState, 'bots' | 'chats' | 'attention'>,
  current: string | null,
  limit = WARM_DESKS,
): string[] {
  const urgent = attentionChatIds(state);
  const priority: string[] = [];
  const rest: string[] = [];
  for (const bot of rosterBots(state)) {
    if (bot.access?.limited) continue;
    const desk = conversationOf(state, bot.id);
    if (!desk || desk.id === current) continue;
    if (urgent.has(desk.id)) priority.push(desk.id);
    else rest.push(desk.id);
  }
  return [...priority, ...rest].slice(0, limit);
}

function warmBatch(
  ids: string[],
  mounted: { current: boolean },
  warm: () => (chatId: string) => Promise<void>,
): Promise<void> {
  const queue = [...ids];
  const worker = async () => {
    for (let id = queue.shift(); id && mounted.current; id = queue.shift()) {
      try {
        await warm()(id);
      } catch {}
    }
  };
  const count = Math.min(CONCURRENCY, queue.length);
  return Promise.all(Array.from({ length: count }, worker)).then(() => undefined);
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
  const urgentSig = state
    ? (state.attention?.chats ?? [])
        .filter((chat) => chat.unread > 0 || chat.actionable > 0 || chat.pending > 0)
        .map((chat) => `${chat.chatId}:${chat.unread}:${chat.actionable}:${chat.pending}`)
        .join()
    : '';
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!settled || !live || !urgentSig) return;
    const { state: now, current: open } = latest.current;
    if (!now) return;
    const urgent = attentionChatIds(now);
    const ids = warmTargets(now, open).filter((id) => urgent.has(id));
    if (!ids.length) return;
    void loadConversation().catch(() => {});
    for (const id of ids) client.setQueryDefaults(stateKey(id), { gcTime: Infinity });
    void warmBatch(ids, mounted, () => latest.current.warm);
  }, [settled, live, urgentSig, client]);
  useEffect(() => {
    if (!settled || !live || !desks) return;
    for (const id of desks.split(',')) client.setQueryDefaults(stateKey(id), { gcTime: Infinity });
    const timer = setTimeout(() => {
      const { state: now, current: open } = latest.current;
      if (!now) return;
      void warmBatch(warmTargets(now, open), mounted, () => latest.current.warm);
    }, AFTER_MS);
    return () => clearTimeout(timer);
  }, [settled, live, desks, client]);
}
