import type { Store } from '../store/index.ts';

export function createEpisodes(store: Store) {
  return {
    current(chatId: string) {
      return store.episodeCurrent(chatId);
    },
    list(chatId: string, limit?: number) {
      return store.episodeList(chatId, limit);
    },
    get(chatId: string, id: string) {
      return store.episode(chatId, id);
    },
    open(chatId: string, title?: string) {
      return store.episodeOpen(chatId, title);
    },
    rename(chatId: string, id: string, title: string, expectedRevision: number) {
      return store.episodeRename(chatId, id, title, expectedRevision);
    },
    close(chatId: string, id: string, expectedRevision: number, reason?: string) {
      return store.episodeClose(chatId, id, expectedRevision, reason);
    },
  };
}
