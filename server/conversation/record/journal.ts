import type { JournalMeta, JournalPayload, Store } from '../../store/index.ts';

export type Journal = ReturnType<typeof createJournal>;

export function createJournal(
  store: Pick<Store, 'journalAppend' | 'journalEntry' | 'journalList'>,
) {
  return {
    append(chatId: string, kind: string, payload?: JournalPayload | null, meta?: JournalMeta) {
      return store.journalAppend(chatId, kind, payload, meta);
    },
    entry(id: string) {
      return store.journalEntry(id);
    },
    list(chatId: string, options?: { after?: number; limit?: number }) {
      return store.journalList(chatId, options);
    },
  };
}
