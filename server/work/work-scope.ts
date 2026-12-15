import type { WorkScope } from './work-items.ts';

type WorkScopeDeps = {
  store: { chat(id: string): { id: string; botId: string } };
  privacy: {
    isGroupChat(chatId: string): boolean;
    chatOwner(chatId: string): string | null;
    botOwner(botId: string): string | null;
    chatAudience(chatId: string): Set<string>;
  };
};
export function createWorkScope({ store, privacy }: WorkScopeDeps) {
  const workScope = (chatId: string, account: string): WorkScope | null => {
    let chat;
    try {
      chat = store.chat(chatId);
    } catch {
      return null;
    }
    if (
      !account ||
      privacy.isGroupChat(chat.id) ||
      privacy.chatOwner(chat.id) !== account ||
      privacy.botOwner(chat.botId) !== account
    )
      return null;
    const audience = privacy.chatAudience(chat.id);
    return audience.size === 1 && audience.has(account) ? { botId: chat.botId, account } : null;
  };
  return { workScope };
}
