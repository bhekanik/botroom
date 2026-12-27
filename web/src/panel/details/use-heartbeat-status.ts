import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  readBotHeartbeat,
  type ActiveWatchView,
  type BotHeartbeatView,
  type UpcomingWakeView,
} from '@/data';
import { useWorkspace } from '@/workspace-context';

export function useHeartbeatStatus(botId: string) {
  const { state } = useWorkspace();
  const client = useQueryClient();
  const context = state.attention?.context;
  const key = useMemo(() => ['bot-heartbeat', context, botId], [context, botId]);
  const cached = context
    ? client.getQueryData<Awaited<ReturnType<typeof readBotHeartbeat>>>(key)
    : undefined;
  const request = useRef(0);
  const [failed, setFailed] = useState<'read' | 'save' | null>(null);
  const [loading, setLoading] = useState(true);
  const [heartbeat, setHeartbeat] = useState<BotHeartbeatView | null>(cached?.heartbeat ?? null);
  const [upcomingWakes, setUpcomingWakes] = useState<UpcomingWakeView[]>(
    cached?.upcomingWakes ?? [],
  );
  const [activeWatches, setActiveWatches] = useState<ActiveWatchView[]>(
    cached?.activeWatches ?? [],
  );

  const load = useCallback(
    async (source: 'read' | 'save' = 'read') => {
      const id = ++request.current;
      setLoading(true);
      try {
        const next = await readBotHeartbeat(botId);
        if (id !== request.current) return;
        if (next?.heartbeat?.botId !== botId || !Array.isArray(next.heartbeat.quietWindows)) {
          setFailed(source);
          return;
        }
        if (context) client.setQueryData(key, next);
        setHeartbeat(next.heartbeat);
        setUpcomingWakes(Array.isArray(next.upcomingWakes) ? next.upcomingWakes : []);
        setActiveWatches(Array.isArray(next.activeWatches) ? next.activeWatches : []);
        setFailed(null);
        return next.heartbeat;
      } catch {
        if (id === request.current) setFailed(source);
      } finally {
        if (id === request.current) setLoading(false);
      }
    },
    [botId, client, context, key],
  );

  useEffect(() => {
    void load();
    return () => {
      request.current++;
    };
  }, [load, state.activityCursor]);

  const applyChange = (next: BotHeartbeatView) => {
    request.current++;
    setLoading(false);
    setFailed(null);
    if (cached) client.setQueryData(key, { ...cached, heartbeat: next });
    setHeartbeat(next);
  };

  return { heartbeat, upcomingWakes, activeWatches, failed, loading, load, applyChange };
}
