import { useMemo } from 'react';
import type { WorkspaceState } from '@/data';
import type { WorkspaceValue } from '@/workspace-context';

type Derived = 'state' | 'bot' | 'chat' | 'botId' | 'chatId' | 'home';

export function useWorkspaceValue({
  state,
  routeId,
  routeBot,
  routeChat,
  loadingChat,
  settled,
  error,
  faces,
  activity,
  refresh,
  openBot,
  openDesk,
  openChat,
  sending,
  setSending,
  card,
  narrow,
  openNewBot,
  grant,
  grantVisit,
  claimGrant,
  dismissGrant,
  groupId,
  openGroup,
  openNewGroup,
  openHome,
}: Omit<WorkspaceValue, Derived> & {
  state: WorkspaceState | undefined;
  routeId: string;
  routeBot: string | null;
  routeChat: string | null;
}): WorkspaceValue | null {
  return useMemo(() => {
    if (!state) return null;
    const bot = state.bots.find((b) => b.id === routeBot) ?? null;
    const chat = state.chats.find((c) => c.id === routeChat && c.botId === routeBot) ?? null;
    return {
      state,
      loadingChat,
      settled,
      error,
      bot,
      chat,
      botId: bot?.id ?? null,
      chatId: chat?.id ?? null,
      faces,
      activity,
      refresh,
      openBot,
      openDesk,
      openChat,
      sending,
      setSending,
      card,
      narrow,
      openNewBot,
      grant,
      grantVisit,
      claimGrant,
      dismissGrant,
      groupId,
      openGroup,
      openNewGroup,
      home: routeId === '/',
      openHome,
    };
  }, [
    state,
    routeId,
    routeBot,
    routeChat,
    loadingChat,
    settled,
    error,
    faces,
    activity,
    refresh,
    openBot,
    openDesk,
    openChat,
    sending,
    setSending,
    card,
    narrow,
    openNewBot,
    grant,
    grantVisit,
    claimGrant,
    dismissGrant,
    groupId,
    openGroup,
    openNewGroup,
    openHome,
  ]);
}
