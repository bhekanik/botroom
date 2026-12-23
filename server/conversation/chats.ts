import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { WORKSPACE_OWNER } from '../access/index.ts';
import { DELEGATION_REFUSALS, childRefusal } from './delegation.ts';
import { deletePiConversations } from '../store/index.ts';
import type { ChatRow, Store } from '../store/index.ts';
import type { Context } from '@earendil-works/chord/context';
import type { ConversationId, ToolRegistration, Tx } from '@earendil-works/pi-durable';

export type ChatsDeps = {
  store: Pick<Store, 'db' | 'chat' | 'bot' | 'addChat' | 'setThread' | 'log'>;
  privacy: { recordChat(chatId: string, account: string): unknown };
  interactions: { attach(chat: ChatRow): unknown };
  piStorage: { db: Parameters<typeof deletePiConversations>[0] };
  toolDefinitions: () => ReadonlyMap<string, ToolRegistration>;
  readonly harness: {
    conversation(
      id: string,
      context: Context,
    ): Promise<
      | {
          commit<Result>(
            change: (tx: Tx) => Result | Promise<Result>,
            context: Context,
          ): Promise<Result>;
        }
      | undefined
    >;
    createConversation(
      spec: {
        ownership: { kind: 'ownerless' };
        agent: {
          model: { provider: string; modelId: string };
          thinkingLevel: 'low' | 'medium' | 'high';
          modelTools?: { add: readonly ToolRegistration[] };
        };
      },
      context: typeof ctx,
    ): Promise<{ id: string }>;
  };
};
export type Chats = ReturnType<typeof createChats>;

export function createChats(deps: ChatsDeps) {
  const { store, privacy, interactions, piStorage } = deps;
  const createChat = (
    botId: string,
    title = '',
    parentId: string | null = null,
    account: string = WORKSPACE_OWNER,
  ): Promise<ChatRow> => startChat(botId, title, parentId, account);
  async function startChat(
    botId: string,
    title: string,
    parentId: string | null,
    account: string,
    startTools: readonly string[] = [],
  ): Promise<ChatRow> {
    const bot = store.bot(botId);
    if (parentId) {
      const p = store.chat(parentId);
      const refusal = childRefusal(p, bot.id);
      if (refusal) throw new Error(DELEGATION_REFUSALS[refusal]);
    }
    const loaded = startTools.map((name) => {
      const definition = deps.toolDefinitions().get(name);
      if (!definition)
        throw new Error(`The tool "${name}" is missing, so this conversation cannot start.`);
      return definition;
    });
    const conversation = await deps.harness.createConversation(
      {
        ownership: { kind: 'ownerless' },
        agent: {
          model: { provider: bot.provider, modelId: bot.model },
          thinkingLevel: 'medium',
          ...(loaded.length ? { modelTools: { add: loaded } } : {}),
        },
      },
      ctx,
    );
    store.db.exec('BEGIN IMMEDIATE');
    try {
      const chat = store.addChat(conversation.id, bot.id, title, parentId);
      if (!parentId) privacy.recordChat(chat.id, account);
      interactions.attach(chat);
      store.db.exec('COMMIT');
      return chat;
    } catch (error) {
      store.db.exec('ROLLBACK');
      await deletePiConversations(piStorage.db, [conversation.id]).catch(() =>
        store.log(
          null,
          'chat',
          'A conversation that failed to start could not be removed from the runtime.',
        ),
      );
      throw error;
    }
  }
  async function startTaskChat(
    botId: string,
    account: string,
    title: unknown,
    options?: { loadTools?: readonly string[] },
  ): Promise<ChatRow> {
    const chat = await startChat(
      botId,
      String(title).slice(0, 120),
      null,
      account,
      options?.loadTools,
    );
    store.setThread(chat.id, botId, 'task', `account:${account}`);
    return chat;
  }
  async function ownerlessDelegatedChat(
    chatId: string,
    account: string,
    beforeMigration: () => Promise<void>,
  ): Promise<ChatRow> {
    const chat = store.chat(chatId);
    if (!chat.parentId) throw new Error('Only a teammate chat can move to ownerless execution.');
    const conversation = await deps.harness.conversation(chat.id, ctx);
    if (!conversation) throw new Error('The teammate conversation is missing.');
    const owned = await conversation.commit(async (tx) => {
      const original = await tx.conversation(chat.id as unknown as ConversationId);
      if (!original) throw new Error('The teammate conversation is missing.');
      return !!original.owner;
    }, ctx);
    if (!owned) return chat;
    await beforeMigration();
    return startChat(chat.botId, chat.title, chat.parentId, account);
  }
  return { createChat, startChat, startTaskChat, ownerlessDelegatedChat };
}
