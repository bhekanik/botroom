import { createInvalidationFeed } from '../application/index.ts';
import { requireBot, tokenMay, ApplicationFailure } from '../access/index.ts';
import { EFFECTS } from '../policy/index.ts';
import type { Principal, Privacy } from '../access/index.ts';
import type { HttpRuntime } from './http-runtime.ts';

type ChatAction = 'read' | 'send' | 'receipt';

export function createAccessChecks({
  runtime,
  privacy,
  principalChecks,
}: {
  runtime: HttpRuntime;
  privacy: Privacy;
  principalChecks: WeakMap<Principal, () => Promise<boolean>>;
}) {
  const soleAudience = (chatId: string, account: string) => {
    const audience = privacy.chatAudience(chatId);
    return audience.size === 1 && audience.has(account);
  };
  const botOfChat = (chatId: string) => {
    try {
      return runtime.store.chat(chatId).botId;
    } catch {
      return null;
    }
  };
  const assertChat = (principal: Principal, chatId: unknown, action: ChatAction) => {
    if (!privacy || typeof chatId !== 'string')
      throw new ApplicationFailure('not_found', 'Chat not found.');
    if (principal.token) {
      requireBot(
        principal,
        action === 'send'
          ? 'chat'
          : action === 'receipt'
            ? principal.token.scopes.includes('read')
              ? 'read'
              : 'chat'
            : 'read',
        botOfChat(chatId),
        'Chat',
      );
      if (action === 'send' && !soleAudience(chatId, principal.account))
        throw new ApplicationFailure(
          'operation_denied',
          'A token cannot post where someone else reads.',
        );
    }
    const account = principal.account;
    if (
      !privacy.canSeeChat(account, chatId) ||
      (action === 'send' && (privacy.isGroupChat(chatId) || !privacy.canSendIn(account, chatId)))
    )
      throw new ApplicationFailure('operation_denied', 'Chat is unavailable to this account.');
  };
  const assertPrincipal = async (principal: Principal) => {
    if (!(await principalChecks.get(principal)?.()))
      throw new ApplicationFailure(
        'operation_denied',
        'This account session is no longer available.',
      );
  };
  const eventFeed =
    runtime.events && privacy
      ? createInvalidationFeed(runtime.events, {
          chat: (principal, id) => privacy.canSeeChat(principal.account, id),
          bot: (principal, id) =>
            privacy.canSeeBot(principal.account, id) ||
            runtime.store
              .chats()
              .some((chat) => chat.botId === id && privacy.canSeeChat(principal.account, chat.id)),
          group: (principal, id) => runtime.groups?.isMember(principal.account, id) === true,
          token: (principal, event) => {
            const token = principal.token;
            if (!token) return true;
            if (!token.scopes.includes('read')) return false;
            if (token.bots === null) return true;
            const { chatId, botId } = event.data;
            if (typeof chatId !== 'string' && typeof botId !== 'string') return false;
            return (
              (typeof chatId !== 'string' || tokenMay(token, 'read', botOfChat(chatId))) &&
              (typeof botId !== 'string' || tokenMay(token, 'read', botId))
            );
          },
        })
      : undefined;
  const ownerEffect = (action: keyof typeof EFFECTS, resource?: string, botId?: string) => {
    if (!runtime.policy || !Object.hasOwn(EFFECTS, action)) return;
    const permission = runtime.policy.decide({ action, ...(resource ? { resource } : {}) }, [
      botId ?? 'owner',
    ]);
    if (permission.decision === 'deny')
      throw new ApplicationFailure(
        'operation_denied',
        `Owner effect blocked by policy: ${permission.reason}`,
      );
  };
  return { soleAudience, botOfChat, assertChat, assertPrincipal, eventFeed, ownerEffect };
}
