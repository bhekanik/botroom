import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { loadConversation } from '@/chat';
import { conversationOf } from '@/data';
import { useWarmConversation } from '@/live';
import { prefetchPanel } from '@/panel';
import { isPanelTab } from '@/routes';
import { useWorkspace } from '@/workspace-context';

const REST_MS = 90;

export function useWarmRow(botId: string) {
  const { state } = useWorkspace();
  const client = useQueryClient();
  const search = useSearch({ strict: false }) as { panel?: unknown };
  const panelOpen = isPanelTab(search.panel);
  const warm = useWarmConversation();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stop = () => clearTimeout(timer.current);
  const now = () => {
    stop();
    const desk = conversationOf(state, botId);
    if (!desk) return;
    void loadConversation().catch(() => {});
    void warm(desk.id);
    if (panelOpen) void prefetchPanel(client, botId, desk.id).catch(() => {});
  };
  const soon = () => {
    stop();
    timer.current = setTimeout(now, REST_MS);
  };
  useEffect(() => stop, []);
  return {
    soon,
    stop,
    pointer: { onPointerEnter: soon, onPointerLeave: stop, onPointerDown: now },
  };
}
