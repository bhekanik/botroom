import { WORKSPACE_OWNER } from '../access/index.ts';
import type { EventBus } from './events.ts';

export type ChatRows = (account: string) => object | null;
export type ChatRowReader = (chatId: string) => Promise<() => ChatRows | null>;
type Publisher = { bus: EventBus; readChat: ChatRowReader | null; closed: boolean };

export function publishChatUpdate(
  live: Publisher,
  { id: chatId, botId }: { id: string; botId: string },
  audience: Iterable<string> | null,
  { status = true }: { status?: boolean } = {},
): void {
  const accounts = audience ? [...audience] : null;
  const plain = () => {
    if (!live.closed) live.bus.publish('chat.updated', { chatId, botId }, { audience: accounts });
  };
  if (!status || !live.readChat) {
    plain();
    return;
  }
  live.readChat(chatId).then((prepare) => {
    if (live.closed) return;
    let rows: ChatRows | null;
    try {
      rows = prepare();
    } catch {
      plain();
      return;
    }
    for (const account of accounts ?? [WORKSPACE_OWNER]) {
      let chat: object | null = null;
      try {
        chat = rows?.(account) ?? null;
      } catch {}
      live.bus.publish(
        'chat.updated',
        chat ? { chatId, botId, chat, account } : { chatId, botId },
        {
          audience: accounts ? [account] : null,
        },
      );
    }
  }, plain);
}
