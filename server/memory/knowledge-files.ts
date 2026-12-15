import { randomUUID } from 'node:crypto';

import {
  readdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  openSync,
  fsyncSync,
  closeSync,
  lstatSync,
  unlinkSync,
} from 'node:fs';

import { join } from 'node:path';

import { invalidateStaleKnowledgeCards } from '../policy/index.ts';

import type { Knowledge } from './knowledge.ts';

import type { KnowledgeNote, NoteSource } from './knowledge-types.ts';

import { opaque } from './knowledge-content.ts';

export function knowledgeRemoveBot(
  knowledge: Pick<Knowledge, 'directory' | 'db' | 'bump'>,
  botId: string,
): number {
  let removed = 0;
  for (const name of readdirSync(knowledge.directory).filter((name) => name.endsWith('.md'))) {
    const path = join(knowledge.directory, name);
    try {
      const record = JSON.parse(readFileSync(path, 'utf8').split('\n')[1] ?? '{}') as {
        botId?: unknown;
      };
      if (record.botId === botId) {
        unlinkSync(path);
        removed += 1;
      }
    } catch {}
  }
  knowledge.db.prepare('DELETE FROM knowledge_index WHERE botId=?').run(botId);
  knowledge.db.prepare('DELETE FROM knowledge_fts WHERE bot_id=?').run(botId);
  if (removed) knowledge.bump();
  return removed;
}

export function knowledgeReleaseChats(
  knowledge: Pick<
    Knowledge,
    'records' | 'decode' | 'directory' | 'bump' | 'publish' | 'encode' | 'rebuild'
  >,
  chatIds: string[],
  keepWithout: (note: KnowledgeNote, rest: NoteSource[]) => boolean,
): { changed: number; removed: number } {
  const gone = new Set(chatIds.map(String));
  const cites = (list: NoteSource[]) => list.some((source) => gone.has(String(source.chatId)));
  const without = (list: NoteSource[]) => list.filter((source) => !gone.has(String(source.chatId)));
  const strip = (note: KnowledgeNote) => ({
    ...note,
    sources: without(note.sources),
    blockedSources: without(note.blockedSources),
  });
  const report = { changed: 0, removed: 0 };
  for (const note of knowledge.records()) {
    const earlier = note.history.map((revision) => knowledge.decode(revision));
    if (![note, ...earlier].some((n) => cites(n.sources) || cites(n.blockedSources))) continue;
    if (cites(note.sources) && !keepWithout(note, without(note.sources))) {
      unlinkSync(join(knowledge.directory, `${note.id}.md`));
      knowledge.bump();
      report.removed++;
      continue;
    }
    knowledge.publish({
      ...strip(note),
      revision: note.revision + 1,
      history: earlier.map((prior) => knowledge.encode({ ...strip(prior), history: [] })),
    });
    report.changed++;
  }
  if (report.removed) {
    const dir = openSync(knowledge.directory, 'r');
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
    knowledge.rebuild();
  }
  return report;
}

export function knowledgeNotes(
  knowledge: Pick<Knowledge, 'directory' | 'decoded' | 'decode' | 'store'>,
): readonly KnowledgeNote[] {
  const scan = () => scanNotes(knowledge);
  return knowledge.store.reads.memo(`knowledge:${knowledge.directory}`, scan) ?? scan();
}

export function knowledgeRecords(
  knowledge: Pick<Knowledge, 'directory' | 'decoded' | 'decode' | 'store'>,
): KnowledgeNote[] {
  return knowledgeNotes(knowledge).map((note) => structuredClone(note));
}

function scanNotes(
  knowledge: Pick<Knowledge, 'directory' | 'decoded' | 'decode'>,
): KnowledgeNote[] {
  const names = readdirSync(knowledge.directory).filter((name) => name.endsWith('.md'));
  const present = new Set(names);
  for (const name of knowledge.decoded.keys())
    if (!present.has(name)) knowledge.decoded.delete(name);
  return names.map((name) => {
    if (!opaque.test(name.slice(0, -3))) throw new Error('Unexpected knowledge filename.');
    const path = join(knowledge.directory, name);
    const info = lstatSync(path, { bigint: true });
    if (!info.isFile()) throw new Error('Knowledge symlinks are not supported.');
    const signature = `${info.ino}:${info.size}:${info.mtimeNs}`;
    let entry = knowledge.decoded.get(name);
    if (entry?.signature !== signature) {
      const note = knowledge.decode(readFileSync(path, 'utf8'));
      if (`${note.id}.md` !== name) throw new Error('Knowledge identity mismatch.');
      entry = { signature, note };
      knowledge.decoded.set(name, entry);
    }
    return entry.note;
  });
}

export function knowledgeRebuild(
  knowledge: Pick<Knowledge, 'db' | 'fault'>,
  notes: KnowledgeNote[],
) {
  const own = !knowledge.db.isTransaction;
  if (own) knowledge.db.exec('BEGIN IMMEDIATE');
  try {
    knowledge.db.exec('DELETE FROM knowledge_index');
    for (const n of notes)
      knowledge.db
        .prepare('INSERT INTO knowledge_index VALUES (?,?,?,?)')
        .run(n.id, n.botId, n.revision, JSON.stringify(n));
    knowledge.db.exec('DELETE FROM knowledge_fts');
    const index = knowledge.db.prepare(
      'INSERT INTO knowledge_fts(id,bot_id,title,tags,body) VALUES (?,?,?,?,?)',
    );
    for (const n of notes)
      if (n.status === 'active') index.run(n.id, n.botId, n.title, n.tags.join(' '), n.body);
    if (
      knowledge.db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='policy_cards'")
        .get()
    ) {
      for (const n of notes) invalidateStaleKnowledgeCards(knowledge.db, n.id, n.revision);
    }
    knowledge.fault('before-index-commit');
    if (own) knowledge.db.exec('COMMIT');
  } catch (e) {
    if (own && knowledge.db.isTransaction) knowledge.db.exec('ROLLBACK');
    throw e;
  }
  return { indexed: notes.length };
}

export function knowledgePublishMarkdown(
  knowledge: Pick<Knowledge, 'decode' | 'encode' | 'directory' | 'fault' | 'bump' | 'rebuild'>,
  markdown: string,
  { rebuild = true }: { rebuild?: boolean } = {},
): KnowledgeNote {
  const note = knowledge.decode(markdown);
  if (knowledge.encode(note) !== markdown)
    throw new Error('Knowledge file is not in canonical form.');
  const temp = join(knowledge.directory, `${note.id}.${randomUUID()}.pending`);
  writeFileSync(temp, markdown, { flag: 'wx', mode: 0o600 });
  const fd = openSync(temp, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  knowledge.fault('before-rename');
  renameSync(temp, join(knowledge.directory, `${note.id}.md`));
  knowledge.bump();
  const dir = openSync(knowledge.directory, 'r');
  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }
  knowledge.fault('after-rename');
  if (rebuild) knowledge.rebuild();
  return note;
}

export function knowledgeFile(knowledge: Pick<Knowledge, 'directory'>, id: string): string | null {
  if (!opaque.test(id)) throw new Error('Invalid knowledge identity.');
  try {
    return readFileSync(join(knowledge.directory, `${id}.md`), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function knowledgeRemoveNote(
  knowledge: Pick<Knowledge, 'directory' | 'bump'>,
  id: string,
): void {
  if (!opaque.test(id)) throw new Error('Invalid knowledge identity.');
  try {
    unlinkSync(join(knowledge.directory, `${id}.md`));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  knowledge.bump();
  const dir = openSync(knowledge.directory, 'r');
  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }
}
