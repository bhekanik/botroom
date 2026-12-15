import { ApplicationFailure } from '../access/index.ts';
import { EFFECTS } from '../policy/index.ts';
import type { Effect, Policy } from '../policy/index.ts';
import type { Groups } from '../groups/index.ts';
import type { Principal, Privacy } from '../access/index.ts';
import type { ChatRow, Store } from '../store/index.ts';

export type GuardRuntime = {
  store: Pick<Store, 'chat'>;
  groups?: Pick<Groups, 'groupOfChat' | 'isMember' | 'get'> | null;
  policy?: Pick<Policy, 'decide'> | null;
};
export type GuardPrivacy = Pick<
  Privacy,
  'canSeeChat' | 'canSeeBot' | 'ownsBot' | 'isGroupChat' | 'canSendIn'
>;
export type Lineage = string[];
export type Guards = ReturnType<typeof createGuards>;

export const notFound = (what: string) => new ApplicationFailure('not_found', `${what} not found.`);
export const denied = (words: string) => new ApplicationFailure('operation_denied', words);

export function createGuards({
  runtime,
  privacy,
}: {
  runtime: GuardRuntime;
  privacy: GuardPrivacy;
}) {
  const chatOf = (principal: Principal, chatId: string): ChatRow => {
    let chat: ChatRow | null = null;
    if (typeof chatId === 'string' && privacy.canSeeChat(principal.account, chatId)) {
      try {
        chat = runtime.store.chat(chatId);
      } catch {}
    }
    if (!chat) throw notFound('Chat');
    return chat;
  };
  const botOfChat = (chatId: string): string | null => {
    try {
      return runtime.store.chat(chatId).botId;
    } catch {
      return null;
    }
  };
  const seeBot = (principal: Principal, botId: string): void => {
    if (typeof botId !== 'string' || !privacy.canSeeBot(principal.account, botId))
      throw notFound('Bot');
  };
  const ownBot = (principal: Principal, botId: string): void => {
    seeBot(principal, botId);
    if (!privacy.ownsBot(principal.account, botId))
      throw denied('Only this bot’s owner can change it.');
  };
  const lineage = (chat: Pick<ChatRow, 'lineage' | 'botId'>): Lineage => [
    ...chat.lineage,
    chat.botId,
  ];
  const sendIn = (principal: Principal, chatId: string): void => {
    if (privacy.isGroupChat(chatId))
      throw new ApplicationFailure('invalid_input', 'Send this in the group.');
    if (!privacy.canSendIn(principal.account, chatId))
      throw denied('This bot is no longer shared with you, so this conversation is read-only.');
  };
  const mayWorkIn = (principal: Principal, chatId: string): void => {
    const groupId = runtime.groups?.groupOfChat(chatId);
    const allowed = groupId
      ? runtime.groups!.isMember(principal.account, groupId) &&
        !runtime.groups!.get(groupId)?.archivedAt
      : privacy.canSendIn(principal.account, chatId);
    if (!allowed)
      throw denied('This bot is no longer shared with you, so this conversation is read-only.');
  };
  const effect = (action: string, resource: string | undefined, where: Lineage): void => {
    if (!runtime.policy || !Object.hasOwn(EFFECTS, action)) return;
    const permission = runtime.policy.decide(
      { action, ...(resource ? { resource } : {}) } as Effect,
      where,
    );
    if (permission.decision === 'deny')
      throw denied(`Owner effect blocked by policy: ${permission.reason}`);
  };
  return { chatOf, botOfChat, seeBot, ownBot, lineage, sendIn, mayWorkIn, effect };
}
