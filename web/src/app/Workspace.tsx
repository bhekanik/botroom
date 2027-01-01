import { useCallback, useLayoutEffect, useState } from 'react';
import { useSearch } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { PHONE_QUERY, SETTINGS_PAGE_QUERY, useMediaQuery } from '@/lib';
import { ApiError, drafts, type WorkspaceState } from '@/data';
import {
  chatUnavailable,
  refreshState,
  useWorkspaceState,
  useActivities,
  isRestored,
  useLive,
} from '@/live';
import { loadConversation } from '@/chat';
import { isPanelTab } from '@/routes';
import { SettingsHost } from '@/settings';
import { DreamAllSummary } from '@/dream';
import { CommandPalette } from '@/palette';
import { KeyboardLayer } from '@/shortcuts';
import {
  GrantVisitContext,
  PANEL_SHEET_QUERY,
  WorkspaceContext,
  type Sending,
} from '@/workspace-context';
import { newBotDialog, useNewBot } from './use-new-bot';
import { useConversationNavigation } from './use-conversation-navigation';
import { useGrantVisit } from './use-grant-visit';
import { usePanelLayout } from './use-panel-layout';
import { useResolvedFaces } from './use-resolved-faces';
import { useSettingsCard, useRouteGuards } from './use-route-guards';
import { useDeepLinkDraft } from './use-deep-link-draft';
import { useWarmChunks } from './use-warm-chunks';
import { useWarmDesks } from './use-warm-desks';
import { useWarmPanel } from './use-warm-panel';
import { useWorkspaceAttention } from './use-workspace-attention';
import { useWorkspaceRoute } from './workspace-route';
import { useWorkspaceValue } from './use-workspace-value';
import { WorkspaceFrame } from './WorkspaceFrame';
import { WorkspaceLoading } from './WorkspaceLoading';

const NewBotDialog = newBotDialog.Component;
const NO_BOTS: WorkspaceState['bots'] = [];

if (/^\/b\//.test(location.pathname)) void loadConversation();

function useDraftContext(state: WorkspaceState | undefined, placeholder: boolean) {
  const context = placeholder
    ? null
    : (state?.people.find((person) => person.you)?.key ?? state?.attention?.context ?? null);
  useLayoutEffect(() => {
    if (context !== null) drafts.setContext(context);
  }, [context]);
}

function useWorkspaceData() {
  const route = useWorkspaceRoute();
  const query = useWorkspaceState(route.routeChat);
  const state = query.data;
  const settled = !!state && !query.isPlaceholderData && !isRestored(route.routeChat);
  const chatGone = !!route.routeChat && chatUnavailable(query.error);
  return { route, query, state, settled, chatGone };
}

export function Workspace() {
  const search = useSearch({ strict: false });
  const { route, query, state, settled, chatGone } = useWorkspaceData();
  const grant = useGrantVisit();
  const client = useQueryClient();
  const narrow = useMediaQuery(PHONE_QUERY);
  const panelSheet = useMediaQuery(PANEL_SHEET_QUERY);
  const settingsPage = useMediaQuery(SETTINGS_PAGE_QUERY);
  const [sending, setSending] = useState<Sending | null>(null);
  useDraftContext(state, query.isPlaceholderData);
  useRouteGuards({ route, state, settled, chatGone });
  useDeepLinkDraft({ botId: route.routeBot, chatId: route.routeChat, draft: search.draft });
  useSettingsCard(search.card);

  const faces = useResolvedFaces(state?.bots ?? NO_BOTS);
  const activity = useActivities(state, route.routeChat, settled);
  useWarmDesks(state, settled, route.routeChat);
  useWarmPanel(state, settled, route.routeChat, !!route.routeBot && isPanelTab(search.panel));
  const { status: connection } = useLive();

  const refresh = useCallback((chatId?: string) => refreshState(client, chatId), [client]);
  const navigation = useConversationNavigation({
    route,
    state,
    settled,
    chatGone,
    search,
    panelSheet,
  });
  const newBot = useNewBot();

  useWorkspaceAttention(state, settled);
  useWarmChunks(!!state && connection === 'live');
  const layout = usePanelLayout({ state, route, panel: search.panel, narrow, panelSheet });
  const error = query.error instanceof ApiError ? query.error : null;
  const value = useWorkspaceValue({
    ...navigation,
    state,
    routeId: route.id,
    routeBot: route.routeBot,
    routeChat: route.routeChat,
    loadingChat: !!route.routeChat && query.isPlaceholderData,
    settled,
    error,
    faces,
    activity,
    refresh,
    sending,
    setSending,
    card: search.card,
    narrow,
    panelSheet,
    settingsPage,
    openNewBot: newBot.openNewBot,
    grant: search.grant,
    groupId: route.groupId,
  });

  if (!value)
    return (
      <WorkspaceLoading
        error={chatGone ? null : error}
        chat={!!route.routeChat}
        retry={() => void query.refetch()}
      />
    );

  return (
    <WorkspaceContext.Provider value={value}>
      <GrantVisitContext.Provider value={grant}>
        <WorkspaceFrame routeId={route.id} layout={layout} />
        <SettingsHost />
        <DreamAllSummary />
        <KeyboardLayer />
        <CommandPalette />
        <NewBotDialog {...newBot.dialog} />
      </GrantVisitContext.Provider>
    </WorkspaceContext.Provider>
  );
}
