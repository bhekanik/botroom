import type { WorkspaceState } from '@/data';
import type { WorkspaceRoute } from './workspace-route';

const CHAT_GONE = 'That conversation isn’t available any more.';
const BOT_GONE = 'That bot isn’t available.';
const DOCTOR_OWNER_ONLY = 'The doctor is only for the workspace owner.';

export type LostRoute = { key: string; message: string; backToBot: string | null };

export const chatGoneRoute = (botId: string, chatId: string): LostRoute => ({
  key: `chat:${chatId}`,
  message: CHAT_GONE,
  backToBot: botId,
});

export function lostRoute(state: WorkspaceState, route: WorkspaceRoute): LostRoute | null {
  if (route.id === '/search' || route.groupId) return null;
  if (route.id === '/doctor')
    return state.doctorSettings
      ? null
      : { key: 'doctor', message: DOCTOR_OWNER_ONLY, backToBot: null };
  if (route.id === '/') return null;
  return lostConversation(state, route.routeBot, route.routeChat);
}

function lostConversation(
  state: WorkspaceState,
  botId: string | null,
  chatId: string | null,
): LostRoute | null {
  if (!botId) return null;
  if (!state.bots.some((bot) => bot.id === botId))
    return { key: `bot:${botId}`, message: BOT_GONE, backToBot: null };
  if (!chatId) return null;
  const chat = state.chats.find((candidate) => candidate.id === chatId);
  return chat?.botId === botId ? null : chatGoneRoute(botId, chatId);
}
