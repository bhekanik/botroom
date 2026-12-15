import { journalIdOf } from '../conversation/index.ts';
import type { Store } from '../store/index.ts';
import type { Knowledge, NoteSource } from './knowledge.ts';

type PiEntry = Parameters<typeof journalIdOf>[2];
export type UnresolvableSource = {
  noteId: string;
  chatId: string;
  entryId: string | number;
  kind: 'source' | 'blocked';
};
export type SourceMigrationReport = {
  notes: number;
  mapped: number;
  unresolvable: UnresolvableSource[];
};

const isPiEntryId = (id: unknown) =>
  Number.isSafeInteger(id) || (typeof id === 'string' && /^\d+$/.test(id));

export async function migrateKnowledgeSources({
  store,
  knowledge,
  entryOf,
}: {
  store: Store;
  knowledge: Knowledge;
  entryOf: (chatId: string, piEntryId: number) => Promise<PiEntry | null>;
}): Promise<SourceMigrationReport> {
  const report: SourceMigrationReport = { notes: 0, mapped: 0, unresolvable: [] };
  const cache = new Map<string, Promise<string | null>>();
  const mapId = async (chatId: string, piId: string | number) => {
    const key = `${chatId}\0${piId}`;
    if (!cache.has(key))
      cache.set(
        key,
        (async () => {
          const reply = store.db
            .prepare(
              "SELECT id FROM journal_entries WHERE chatId=? AND piEntryId=? AND kind='message'",
            )
            .get(chatId, String(piId)) as { id: string } | undefined;
          if (reply) return reply.id;
          const entry = await entryOf(chatId, Number(piId));
          return entry ? (journalIdOf(store, chatId, entry) as string | null) : null;
        })(),
      );
    return cache.get(key)!;
  };
  for (const note of knowledge.records()) {
    let changed = false;
    const convert = async (list: NoteSource[], kind: 'source' | 'blocked') => {
      const out: NoteSource[] = [];
      for (const source of list) {
        if (!isPiEntryId(source.entryId)) {
          out.push(source);
          continue;
        }
        let id: string | null = null;
        try {
          id = await mapId(source.chatId, source.entryId);
        } catch {}
        if (id) {
          out.push({ ...source, entryId: id });
          report.mapped++;
          changed = true;
        } else {
          out.push(source);
          report.unresolvable.push({
            noteId: note.id,
            chatId: source.chatId,
            entryId: source.entryId,
            kind,
          });
        }
      }
      return out;
    };
    const sources = await convert(note.sources, 'source');
    const blockedSources = await convert(note.blockedSources, 'blocked');
    if (!changed) continue;
    knowledge.publish({ ...note, sources, blockedSources });
    report.notes++;
  }
  return report;
}
