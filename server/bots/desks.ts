import { fitPayload } from '../store/index.ts';
import type { ChatRow, JournalMeta, JournalPayload, Store } from '../store/index.ts';

type Segment = { id: string };
export type DeskDeps = {
  store: Pick<Store, 'deskFor' | 'setThread' | 'thread' | 'chat'>;
  startChat: (
    botId: string,
    title: string,
    parentId: null,
    account: string,
  ) => Promise<{ id: string }>;
  discardChat: (chatId: string) => Promise<unknown>;
  episodes: {
    current(chatId: string): Segment | null | undefined;
    open(chatId: string, title: string): Segment;
  };
  journal: {
    append(chatId: string, kind: string, payload: JournalPayload, meta: JournalMeta): unknown;
  };
  owner?: string;
};
export type MessageOrigin = { source?: string; tokenName?: string | null; account?: string };
export type Desks = ReturnType<typeof createDesks>;

export function createDesks({
  store,
  startChat,
  discardChat,
  episodes,
  journal,
  owner = 'owner',
}: DeskDeps) {
  const starts = new Map<string, Promise<ChatRow>>();
  const audienceOf = (account: string) =>
    account === owner
      ? 'account:owner'
      : account.startsWith('account:')
        ? account
        : `account:${account}`;

  function current(botId: string, account: string) {
    return store.deskFor(botId, audienceOf(account));
  }

  async function ensure(botId: string, account: string, _actionId?: unknown): Promise<ChatRow> {
    const audience = audienceOf(account);
    const existing = store.deskFor(botId, audience);
    if (existing) {
      if (!episodes.current(existing.id)) episodes.open(existing.id, 'New chapter');
      return existing;
    }
    const key = `${botId}\0${audience}`;
    if (starts.has(key)) return starts.get(key)!;
    const start = (async () => {
      const chat = await startChat(botId, '', null, account);
      try {
        store.setThread(chat.id, botId, 'desk', audience);
      } catch (error) {
        const winner = store.deskFor(botId, audience);
        await discardChat(chat.id);
        if (winner) return winner;
        throw error;
      }
      episodes.open(chat.id, 'New chapter');
      return store.chat(chat.id);
    })().finally(() => starts.delete(key));
    starts.set(key, start);
    return start;
  }

  function recordMessage(
    chatId: string,
    run: { id: string; requestId: string },
    content: string,
    { source = 'owner', tokenName = null, account = owner }: MessageOrigin = {},
  ) {
    const thread = store.thread(chatId);
    if (!thread || thread.kind !== 'desk') return null;
    const segment = episodes.current(chatId) ?? episodes.open(chatId, 'New chapter');
    return journal.append(
      chatId,
      'message',
      fitPayload({
        role: 'person',
        text: content,
        requestId: run.requestId,
        source,
        ...(tokenName ? { via: tokenName } : {}),
      }),
      {
        id: `message-${run.id}`,
        episodeId: segment.id,
        runId: run.id,
        authorKind: 'person',
        authorId: account,
        audience: thread.audience,
      },
    );
  }

  return { ensure, current, recordMessage, audienceOf };
}
