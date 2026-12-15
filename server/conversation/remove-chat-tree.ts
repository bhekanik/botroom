import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { deletePiConversations, piBusy } from '../store/index.ts';
import type { Store } from '../store/index.ts';

type CitingNote = { botId: string; sources: NoteSource[] };
type NoteSource = { chatId: string };
type PerChat = { delete(chatId: string): unknown };
export type ChatTreeRemovalDeps = {
  store: Pick<Store, 'chats'>;
  piStorage: { db: Parameters<typeof deletePiConversations>[0] & Parameters<typeof piBusy>[0] };
  privacy: {
    chatAudience(chatId: string): Set<string>;
    botOwner(botId: string): string | null | undefined;
  };
  knowledge: {
    releaseChats(
      chatIds: string[],
      keepWithout: (note: CitingNote, rest: NoteSource[]) => boolean,
    ): unknown;
  };
  views: PerChat & { get(chatId: string): { dispose(): unknown } | undefined };
  histories: PerChat;
  stopEpochs: PerChat;
  activeRuns: PerChat;
  knowledgeQueries: PerChat;
  deleteRows: (rootId: string) => { attachmentIds: string[] };
  attachments: { directory: string };
};

export function createChatTreeRemoval(deps: ChatTreeRemovalDeps) {
  const {
    store,
    piStorage,
    privacy,
    knowledge,
    views,
    histories,
    stopEpochs,
    activeRuns,
    knowledgeQueries,
    deleteRows,
    attachments,
  } = deps;
  async function removeChatTree(rootId: string): Promise<boolean> {
    const chatIds = () =>
      store
        .chats()
        .filter((c) => c.rootId === rootId)
        .map((c) => c.id);
    const tree = chatIds();
    if (await piBusy(piStorage.db, tree)) return false;
    const seers = (note: CitingNote, sources: NoteSource[]): Set<string | null | undefined> =>
      sources.length
        ? sources
            .map((source) => privacy.chatAudience(source.chatId))
            .reduce((both, next) => new Set([...both].filter((account) => next.has(account))))
        : new Set([privacy.botOwner(note.botId)]);
    knowledge.releaseChats(tree, (note, rest) => {
      const before = seers(note, note.sources);
      return [...seers(note, rest)].every((account) => before.has(account));
    });
    await deletePiConversations(piStorage.db, tree);
    for (const id of tree) {
      views.get(id)?.dispose();
      views.delete(id);
      histories.delete(id);
      stopEpochs.delete(id);
      activeRuns.delete(id);
      knowledgeQueries.delete(id);
    }
    const { attachmentIds } = deleteRows(rootId);
    for (const id of attachmentIds)
      await unlink(join(attachments.directory, id)).catch((error: { code?: string }) => {
        if (error.code !== 'ENOENT') throw error;
      });
    return true;
  }
  return { removeChatTree };
}
