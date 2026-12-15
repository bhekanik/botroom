import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Activity, ActivityState } from '@/faces';
import { botActivity } from './bot-activity';
import type { WorkspaceState } from '@/data';

const DONE_MS = 1800;
const CONFIRM_MS = 5000;
const BUSY: ReadonlySet<ActivityState> = new Set(['thinking', 'writing', 'working']);
const IDLE: Activity = { state: 'idle', chatId: null, label: '', since: null, needsYou: 0 };

function resolveActivity(
  state: WorkspaceState,
  botId: string,
  selectedChatId: string | null,
): Activity {
  const server = state.bots.find((bot) => bot.id === botId)?.activity;
  if (!server) return botActivity(state, botId, selectedChatId);
  if (
    selectedChatId &&
    BUSY.has(server.state) &&
    server.chatId !== selectedChatId &&
    state.chats.some((c) => c.id === selectedChatId && c.botId === botId && c.busy)
  ) {
    const local = botActivity(state, botId, selectedChatId);
    if (BUSY.has(local.state) && local.chatId === selectedChatId)
      return { ...local, needsYou: server.needsYou };
  }
  return server;
}

export function finishedRuns(
  state: WorkspaceState,
  current: ReadonlyMap<string, Activity>,
  previous: Map<string, Activity>,
  awaiting: Map<string, { chatId: string | null; until: number }>,
  now: number,
): string[] {
  const finished: string[] = [];
  for (const [botId, activity] of current) {
    const before = previous.get(botId);
    previous.set(botId, activity);
    if (before && BUSY.has(before.state) && activity.state === 'idle')
      awaiting.set(botId, { chatId: before.chatId, until: now + CONFIRM_MS });
    else if (activity.state !== 'idle') awaiting.delete(botId);
    const wait = awaiting.get(botId);
    if (!wait) continue;
    if (wait.until < now) {
      awaiting.delete(botId);
      continue;
    }
    const chats = state.chats.filter(
      (c) => c.botId === botId && (!wait.chatId || c.id === wait.chatId),
    );
    if (chats.some((c) => c.busy)) continue;
    if (chats.some((c) => c.lastRunStatus === 'completed')) {
      finished.push(botId);
      awaiting.delete(botId);
    } else if (chats.some((c) => c.lastRunStatus && c.lastRunStatus !== 'running'))
      awaiting.delete(botId);
  }
  return finished;
}

type ActivityHistory = {
  state: WorkspaceState | undefined;
  base: ReadonlyMap<string, Activity>;
  settled: boolean;
  previous: Map<string, Activity>;
  awaiting: Map<string, { chatId: string | null; until: number }>;
};

export function useActivities(
  state: WorkspaceState | undefined,
  selectedChatId: string | null,
  settled: boolean,
) {
  const base = useMemo(() => {
    const map = new Map<string, Activity>();
    for (const bot of state?.bots ?? [])
      map.set(bot.id, resolveActivity(state!, bot.id, selectedChatId));
    return map;
  }, [state, selectedChatId]);

  const [history, setHistory] = useState<ActivityHistory>(() => ({
    state: undefined,
    base: new Map(),
    settled: false,
    previous: new Map(),
    awaiting: new Map(),
  }));
  const [doneUntil, setDoneUntil] = useState<Record<string, number>>({});
  if (state !== history.state || base !== history.base || settled !== history.settled) {
    const next = { ...history, state, base, settled };
    if (state && settled) {
      next.previous = new Map(history.previous);
      next.awaiting = new Map(history.awaiting);
      const now = Date.now();
      const finished = finishedRuns(state, base, next.previous, next.awaiting, now);
      if (finished.length)
        setDoneUntil({
          ...doneUntil,
          ...Object.fromEntries(finished.map((id) => [id, now + DONE_MS])),
        });
    }
    setHistory(next);
  }
  useEffect(() => {
    const ends = Object.values(doneUntil);
    if (!ends.length) return;
    const timer = setTimeout(
      () =>
        setDoneUntil((current) =>
          Object.fromEntries(Object.entries(current).filter(([, t]) => t > Date.now())),
        ),
      Math.max(0, Math.min(...ends) - Date.now()) + 20,
    );
    return () => clearTimeout(timer);
  }, [doneUntil]);

  const activities = useMemo(() => {
    const now = Date.now();
    const map = new Map<string, Activity>();
    for (const [id, activity] of base) {
      map.set(
        id,
        activity.state === 'idle' && (doneUntil[id] ?? 0) > now
          ? { ...activity, state: 'done', label: 'Done' }
          : activity,
      );
    }
    return map;
  }, [base, doneUntil]);
  return useCallback((id: string): Activity => activities.get(id) ?? IDLE, [activities]);
}
