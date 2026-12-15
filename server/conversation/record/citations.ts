import { journalPrunedAt, prunedWords } from '../../store/index.ts';
import type { Store } from '../../store/index.ts';

const CITABLE = new Set(['message', 'outcome']);

export type CitationDeps = {
  store: Pick<Store, 'journalEntry' | 'db'>;
  compactions: {
    coveringRuns(runIds: Array<string | null | undefined>): Map<string, string>;
    latestRecorded(chatId: string): { id: string } | null | undefined;
  };
};
export type CitedOriginal = {
  journalEntryId: string;
  role: 'person' | 'bot' | 'system';
  text: string;
  at: number;
  compactionId: string | null;
};

export function createCitations({ store, compactions }: CitationDeps) {
  function original(chatId: string, journalId: unknown): CitedOriginal | null {
    if (typeof journalId !== 'string' || !journalId) return null;
    const row = store.journalEntry(journalId);
    if (!row || row.chatId !== chatId || !CITABLE.has(row.kind)) return null;
    const role =
      row.authorKind === 'person' ? 'person' : row.authorKind === 'bot' ? 'bot' : 'system';
    const compactionId = row.runId
      ? (compactions.coveringRuns([row.runId]).get(row.runId) ?? null)
      : null;
    return {
      journalEntryId: row.id,
      role,
      text: typeof row.payload?.text === 'string' ? row.payload.text : '',
      at: row.createdAt,
      compactionId,
    };
  }

  function missing(chatId: string, journalId?: unknown) {
    const record = compactions.latestRecorded(chatId);
    const prunedAt =
      typeof journalId === 'string' ? journalPrunedAt(store.db, chatId, journalId) : null;
    return {
      message: prunedAt
        ? prunedWords(prunedAt)
        : record
          ? 'No entry of this conversation holds that citation. Its condensed record holds a summary, not the original.'
          : 'No entry of this conversation holds that citation.',
      compactionId: record?.id ?? null,
    };
  }

  return { original, missing };
}
