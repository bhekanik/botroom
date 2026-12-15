import {
  newRequestId,
  shareBot as shareBotOperation,
  groupTitle,
  type Bot,
  type Chat,
  type Person,
  type WorkspaceState,
} from '@/data';
import { latestChat } from '@/live';

export function ownsBot(
  state: Pick<WorkspaceState, 'bots'> & { viewer?: unknown },
  bot: Bot,
): boolean {
  if (bot.access) return bot.access.mine;
  const viewer = (state as { viewer?: { owner?: unknown } }).viewer;
  return viewer?.owner !== false;
}

export function otherPeople(state: Pick<WorkspaceState, 'people'>): Person[] {
  return state.people.filter((person) => !person.you);
}

export function rosterBots(state: Pick<WorkspaceState, 'bots'>): Bot[] {
  return state.bots.filter((bot) => !bot.access?.groupOnly);
}

export function sharingLine(
  access: { mine: boolean; owner: string | null; sharedWith: { name: string | null }[] } | null,
): string | null {
  if (!access) return null;
  if (!access.mine) return access.owner ? `Shared by ${access.owner}` : 'Shared with you';
  const names = access.sharedWith.map((s) => s.name).filter((name): name is string => !!name);
  return names.length ? `Shared with ${names.join(', ')}` : null;
}

export function canSend(chat: Chat | null): boolean {
  return chat?.access?.canSend !== false;
}

export function canStartChats(bot: Bot): boolean {
  return !bot.access?.limited && !bot.access?.groupOnly;
}

export function canAsk(state: Pick<WorkspaceState, 'chats'>, bot: Bot): boolean {
  if (canStartChats(bot)) return true;
  const chat = latestChat(state, bot.id);
  return !!chat && canSend(chat);
}

export function startBlockedLine(bot: Bot): string {
  return `Only ${bot.access?.owner ?? 'the bot’s owner'} can talk to ${bot.name} directly.`;
}

export function ownerOnlyLine(bot: Bot): string {
  return `Only ${bot.access?.owner ?? 'the bot’s owner'} can change this.`;
}

export function chatGroup(
  state: Pick<WorkspaceState, 'groups' | 'bots'>,
  chat: Chat | null,
): { id: string; title: string } | null {
  if (!chat?.groupId) return null;
  const group = state.groups.find((g) => g.id === chat.groupId);
  return {
    id: chat.groupId,
    title: group
      ? groupTitle(group, (id) => state.bots.find((bot) => bot.id === id)?.name ?? 'A bot')
      : 'the group',
  };
}

export function shareBot(botId: string, person: string, shared: boolean) {
  return shareBotOperation(botId, person, shared, newRequestId());
}
