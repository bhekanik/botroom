import { createHash } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { OperationId } from '../../contracts/index.ts';
import { OperationIdentityConflict, WORKSPACE_OWNER } from '../access/index.ts';
import { piBusy } from '../store/index.ts';
import { ConversationClearError, clearRows, clearPiConversation } from './conversation-clear.ts';
import { conversationChats } from '../store/index.ts';
import type { Store } from '../store/index.ts';
import type { ClearedRows } from './conversation-clear.ts';

export type ConversationClearResult = {
  botId: string;
  chatId: string | null;
  runs: number;
  chats: number;
  attachments: number;
  replayed: boolean;
};
type ClearReceipt = {
  operation: string;
  targetId: string;
  payloadHash: string;
  status: string;
  result: string;
};
type ClearReceipts = {
  find(account: string, operationId: string): ClearReceipt | null;
  claim(input: {
    account: string;
    operationId: string;
    operation: 'conversation.clear';
    targetId: string;
    payloadHash: string;
  }): { created: boolean };
  complete(
    account: string,
    operationId: string,
    status: 'succeeded',
    result: ConversationClearResult,
  ): unknown;
};
type PerChat = { delete(chatId: string | number): unknown };
export type ConversationClearDeps = {
  store: Pick<Store, 'db' | 'log'>;
  privacy: {
    ownsBot(account: string, botId: string): boolean;
    chatOwner(chatId: string): string | null | undefined;
    isGroupChat(chatId: string): boolean;
  };
  deletingBots: { has(botId: string): boolean };
  clearingRoots: {
    has(rootId: string): boolean;
    add(rootId: string): unknown;
    delete(rootId: string): unknown;
  };
  desks: { current(botId: string, account: string): { id: string } | null | undefined };
  live: {
    chatAudience(chatId: string): Iterable<string> | null;
    touch(): unknown;
    unwatch?(chatId: string): void;
  };
  stopTree: (chatId: string, options?: { scripts?: boolean }) => Promise<unknown>;
  withdrawQueuedWrites: (chatIds: readonly string[]) => Promise<unknown>;
  startAfresh: (chatId: string) => Promise<unknown>;
  trackedRuns: { get(runId: string): Promise<unknown> | undefined };
  submissionStarts: { get(chatId: string): { promise?: Promise<unknown> | null } | undefined };
  recaps: { stop(chatId: string): unknown };
  clearSettleMs: number;
  execution: { activeJobs(chatId: string): unknown[] };
  piStorage: { db: Parameters<typeof piBusy>[0] & Parameters<typeof clearPiConversation>[0] };
  episodes: { current(chatId: string): unknown; open(chatId: string, title: string): unknown };
  views: PerChat & { get(chatId: string | number): { dispose(): unknown } | undefined };
  activeRuns: PerChat;
  knowledgeQueries: PerChat;
  attachments: { directory: string };
  readonly attention: { forget(eventIds: readonly number[]): void };
  events: {
    publish(
      event: 'transcript.appended' | 'chat.updated',
      payload: { chatId: string | null; botId?: string },
      options: { audience: Iterable<string> },
    ): unknown;
  };
  createReceipts: () => ClearReceipts;
  readonly libraryPending: { get(chatId: string): Promise<unknown> | undefined };
  readonly histories: PerChat;
};

export function createConversationClear(deps: ConversationClearDeps) {
  const {
    store,
    privacy,
    deletingBots,
    clearingRoots,
    desks,
    live,
    stopTree,
    withdrawQueuedWrites,
    startAfresh,
    trackedRuns,
    submissionStarts,
    recaps,
    clearSettleMs,
    execution,
    piStorage,
    episodes,
    views,
    activeRuns,
    knowledgeQueries,
    attachments,
    events,
    createReceipts,
  } = deps;
  let clearReceipts: ClearReceipts | null = null;

  async function clearConversation({
    botId,
    operationId,
    account = WORKSPACE_OWNER,
  }: {
    botId?: unknown;
    operationId?: unknown;
    account?: string;
  } = {}): Promise<ConversationClearResult> {
    if (typeof botId !== 'string' || !botId) throw new ConversationClearError('invalid_bot');
    if (!store.db.prepare('SELECT 1 FROM bots WHERE id=?').get(botId))
      throw new ConversationClearError('bot_not_found');
    if (!privacy.ownsBot(account, botId)) throw new ConversationClearError('bot_not_owned');
    if (deletingBots.has(botId)) throw new ConversationClearError('still_stopping');
    const operation = OperationId.parse(operationId);
    clearReceipts ??= createReceipts();
    const payloadHash = createHash('sha256')
      .update(JSON.stringify(['conversation.clear', account, botId]))
      .digest('hex');
    const recorded = (): ConversationClearResult | null => {
      const prior = clearReceipts!.find(account, operation);
      if (!prior) return null;
      if (
        prior.operation !== 'conversation.clear' ||
        prior.targetId !== botId ||
        prior.payloadHash !== payloadHash
      )
        throw new OperationIdentityConflict();
      return prior.status === 'succeeded'
        ? { ...(JSON.parse(prior.result) as ConversationClearResult), replayed: true }
        : null;
    };
    const replay = recorded();
    if (replay) return replay;
    const desk = desks.current(botId, account);
    if (desk && (privacy.chatOwner(desk.id) !== account || privacy.isGroupChat(desk.id)))
      throw new ConversationClearError('bot_not_owned');
    const rootId = desk?.id ?? null;
    if (rootId !== null && clearingRoots.has(rootId))
      throw new ConversationClearError('still_stopping');
    if (rootId !== null) clearingRoots.add(rootId);
    try {
      const treeIds = () => conversationChats(store.db, rootId!);
      let audience = null;
      if (rootId !== null) {
        audience = live.chatAudience(rootId);
        const stopped = new Set<string>();
        const stopTrees = async () => {
          for (const id of treeIds())
            if (!stopped.has(id)) {
              stopped.add(id);
              await stopTree(id, { scripts: true });
            }
        };
        await stopTrees();
        const unfinished = () => {
          const ids = treeIds();
          const runs = store.db
            .prepare(`SELECT id FROM runs WHERE chatId IN (${ids.map(() => '?').join(',')})`)
            .all(...ids) as Array<{ id: string }>;
          return [
            ...runs.map((row) => trackedRuns.get(row.id)),
            ...ids.map((id) => deps.libraryPending.get(id)),
            ...ids.map((id) => submissionStarts.get(id)?.promise),
          ].filter(Boolean);
        };
        await Promise.all(treeIds().map((id) => recaps.stop(id)));
        const settleBy = Date.now() + clearSettleMs;
        let timer!: NodeJS.Timeout;
        const timeout = new Promise<void>((resolve) => {
          timer = setTimeout(resolve, clearSettleMs);
          timer.unref?.();
        });
        try {
          await Promise.race([Promise.allSettled(unfinished()), timeout]);
        } finally {
          clearTimeout(timer);
        }
        await stopTrees();
        const jobsStopping = () => treeIds().some((id) => execution.activeJobs(id).length);
        while (jobsStopping() && Date.now() < settleBy)
          await new Promise<void>((resolve) => {
            setTimeout(resolve, Math.min(100, clearSettleMs)).unref?.();
          });
        if (unfinished().length || jobsStopping() || (await piBusy(piStorage.db, treeIds())))
          throw new ConversationClearError('still_stopping');
        await withdrawQueuedWrites(treeIds());
        for (const id of treeIds()) await startAfresh(id);
        await clearPiConversation(
          piStorage.db,
          rootId,
          treeIds().filter((id) => id !== rootId),
        );
      }
      const late = recorded();
      if (late) return late;
      let cleared: ClearedRows & { result: ConversationClearResult };
      store.db.exec('BEGIN IMMEDIATE');
      try {
        if (
          !clearReceipts!.claim({
            account,
            operationId: operation,
            operation: 'conversation.clear',
            targetId: botId,
            payloadHash,
          }).created
        )
          throw new OperationIdentityConflict();
        const rows: ClearedRows =
          rootId === null
            ? {
                chatIds: [],
                descendantIds: [],
                runIds: [],
                attachmentIds: [],
                eventIds: [],
                removed: {},
              }
            : clearRows(store.db, { rootId });
        if (rootId !== null && !episodes.current(rootId)) episodes.open(rootId, 'New chapter');
        cleared = {
          ...rows,
          result: {
            botId,
            chatId: rootId,
            runs: rows.runIds.length,
            chats: rows.descendantIds.length,
            attachments: rows.attachmentIds.length,
            replayed: false,
          },
        };
        clearReceipts!.complete(account, operation, 'succeeded', cleared.result);
        store.log(
          null,
          'conversation',
          `Cleared a conversation and kept its bot: ${cleared.result.runs} turns, ${cleared.result.chats} delegated chats, ${cleared.result.attachments} files.`,
        );
        store.db.exec('COMMIT');
      } catch (error) {
        if (store.db.isTransaction) store.db.exec('ROLLBACK');
        throw error;
      }
      deps.attention.forget(cleared.eventIds);
      const names = (id: string): Array<string | number> => {
        const number = Number(id);
        return Number.isFinite(number) ? [...new Set([id, number, String(number)])] : [id];
      };
      for (const id of cleared.chatIds.flatMap(names)) {
        live.unwatch?.(String(id));
        views.get(id)?.dispose();
        views.delete(id);
        deps.histories.delete(id);
        activeRuns.delete(id);
        knowledgeQueries.delete(id);
      }
      for (const id of cleared.attachmentIds)
        await unlink(join(attachments.directory, id)).catch((error: { code?: string }) => {
          if (error.code !== 'ENOENT') throw error;
        });
      if (audience) {
        events.publish('transcript.appended', { chatId: rootId }, { audience });
        events.publish('chat.updated', { chatId: rootId, botId }, { audience });
      }
      live.touch();
      return cleared.result;
    } finally {
      if (rootId !== null) clearingRoots.delete(rootId);
    }
  }
  return { clearConversation };
}
