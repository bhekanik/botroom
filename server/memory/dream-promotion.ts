import { sensitive } from '../trust/index.ts';
import { ABOUT_YOU_CATEGORIES, ABOUT_YOU_LIMITS, oneLine } from './about-you.ts';
import { addressesBot } from './dream-effects.ts';
import { typographic } from './dream-proposal.ts';
import type {
  DreamJob,
  DreamPromotable,
  DreamPromotionEffect,
  DreamProposal,
  DreamReport,
} from './dream-records.ts';
import type { Dream } from './dream.ts';
import type { KnowledgeNote } from './knowledge.ts';

export const PROMOTION_LIMITS = Object.freeze({ entries: 6, notes: 8, chars: 8000, excerpt: 300 });

const PROMOTION_READER = 2;

export type PersonSave = { status: string; id?: string };

export function createNoteReads(dream: Pick<Dream, 'db'>): void {
  dream.db.exec(
    'CREATE TABLE IF NOT EXISTS dream_note_reads(botId TEXT NOT NULL,noteId TEXT NOT NULL,revision INTEGER NOT NULL,readAt INTEGER NOT NULL,PRIMARY KEY(botId,noteId))',
  );
  const columns = dream.db.prepare('PRAGMA table_info(dream_note_reads)').all() as {
    name: string;
  }[];
  if (!columns.some((column) => column.name === 'reader'))
    dream.db.exec('ALTER TABLE dream_note_reads ADD COLUMN reader INTEGER NOT NULL DEFAULT 1');
}

export function fullNumber(text: string): boolean {
  for (const match of text.matchAll(/\d(?:[ -]?\d){12,18}/g)) {
    const digits = match[0].replace(/\D/g, '');
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let digit = Number(digits[digits.length - 1 - i]);
      if (i % 2 === 1) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
      sum += digit;
    }
    if (sum % 10 === 0) return true;
  }
  return /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}\b/.test(text);
}

export function neverStored(text: string): boolean {
  return sensitive(text) || fullNumber(text) || addressesBot(text);
}

function fromPrivateChats(dream: Dream, note: KnowledgeNote, account: string): boolean {
  return note.sources.every((source) => {
    try {
      return (
        dream.profile!.aboutYou.applies(source.chatId, account).used &&
        dream.eligible(source.chatId)
      );
    } catch {
      return false;
    }
  });
}

function promotableNote(dream: Dream, botId: string, account: string, note: KnowledgeNote) {
  return (
    note.botId === botId &&
    note.scope === 'private' &&
    dream.knowledge.eligible(botId, note) &&
    fromPrivateChats(dream, note, account)
  );
}

export function promotableNotes(dream: Dream, botId: string, account: string): DreamPromotable[] {
  const read = new Map(
    (
      dream.db
        .prepare('SELECT noteId, revision, reader FROM dream_note_reads WHERE botId=?')
        .all(botId) as {
        noteId: string;
        revision: number;
        reader: number;
      }[]
    ).map((row) => [row.noteId, row]),
  );
  const current = (note: KnowledgeNote) => read.get(note.id)?.revision === note.revision;
  const waiting = dream.knowledge
    .records()
    .filter(
      (note) =>
        !(current(note) && read.get(note.id)!.reader >= PROMOTION_READER) &&
        promotableNote(dream, botId, account, note),
    )
    .sort(
      (a, b) =>
        Number(current(a)) - Number(current(b)) ||
        Number(a.type !== 'synthesis') - Number(b.type !== 'synthesis') ||
        a.created.localeCompare(b.created) ||
        a.id.localeCompare(b.id),
    );
  const out: DreamPromotable[] = [];
  let chars = 0;
  for (const note of waiting) {
    const room = PROMOTION_LIMITS.chars - chars;
    if (out.length >= PROMOTION_LIMITS.notes || (out.length && note.body.length > room)) break;
    const body = note.body.slice(0, room);
    out.push({ id: note.id, revision: note.revision, title: note.title, body });
    chars += body.length;
  }
  return out;
}

export function planPromotions(
  jobId: string,
  proposal: DreamProposal,
  promotable: DreamPromotable[],
  known: readonly { id: string; text: string }[],
): {
  effects: DreamPromotionEffect[];
  dropped: { noteId: string; status: string }[];
  reads: { id: string; revision: number }[];
} {
  if (proposal.promote !== undefined && !Array.isArray(proposal.promote))
    throw new Error('Dream promotions are not a list.');
  const effects: DreamPromotionEffect[] = [],
    dropped: { noteId: string; status: string }[] = [],
    seen = new Set(known.map((line) => oneLine(line.text).toLowerCase()));
  const listed = proposal.promote ?? [];
  let fresh = false;
  for (const [index, entry] of listed.entries()) {
    const note =
      entry && typeof entry === 'object' && Number.isSafeInteger(entry.note)
        ? promotable[entry.note]
        : undefined;
    const text = typeof entry?.text === 'string' ? oneLine(entry.text) : '';
    const excerpt = typeof entry?.excerpt === 'string' ? oneLine(entry.excerpt) : '';
    const against = Number.isSafeInteger(entry?.conflicts) ? known[entry.conflicts!] : undefined;
    const status =
      !note ||
      (entry.conflicts !== undefined && !against) ||
      Object.keys(entry).some(
        (key) => !['note', 'text', 'category', 'excerpt', 'conflicts'].includes(key),
      ) ||
      !text ||
      text.length > ABOUT_YOU_LIMITS.text ||
      !ABOUT_YOU_CATEGORIES.includes(entry.category)
        ? 'invalid'
        : index >= PROMOTION_LIMITS.entries
          ? 'over_limit'
          : !excerpt ||
              excerpt.length > PROMOTION_LIMITS.excerpt ||
              !typographic(note.body).includes(typographic(excerpt))
            ? 'not_in_note'
            : neverStored(`${text}\n${excerpt}`)
              ? 'refused'
              : null;
    if (status) {
      dropped.push({ noteId: note?.id ?? '', status });
      continue;
    }
    if (!seen.has(text.toLowerCase())) fresh = true;
    seen.add(text.toLowerCase());
    effects.push({
      kind: 'promotion',
      id: `${jobId}:promotion:${index}`,
      input: { text, category: entry.category, excerpt, ...(against ? { against } : {}) },
      note: { id: note!.id, revision: note!.revision },
      sources: [],
    });
  }
  const held = new Set(
    listed.length >= PROMOTION_LIMITS.entries && fresh
      ? listed.map((entry) =>
          Number.isSafeInteger(entry?.note) ? promotable[entry.note]?.id : undefined,
        )
      : [],
  );
  return {
    effects,
    dropped,
    reads: promotable
      .filter((note) => !held.has(note.id))
      .map(({ id, revision }) => ({ id, revision })),
  };
}

export function saveForPerson(save: () => { id: string; existing?: boolean }): PersonSave {
  try {
    const saved = save();
    return { status: saved.existing ? 'known' : 'saved', id: saved.id };
  } catch (error) {
    return {
      status: /removed from About you/.test((error as Error).message) ? 'blocked' : 'refused',
    };
  }
}

export function promote(dream: Dream, job: DreamJob, effect: DreamPromotionEffect): PersonSave {
  const account = dream.accountOf(job.botId);
  const { aboutYou, proposals } = dream.profile!;
  if (!aboutYou.applies(job.chatId, account).used) return { status: 'off' };
  const note = dream.knowledge.records().find((n) => n.id === effect.note.id);
  if (
    !note ||
    note.revision !== effect.note.revision ||
    !promotableNote(dream, job.botId, account, note) ||
    !typographic(note.body).includes(typographic(effect.input.excerpt))
  )
    return { status: 'changed' };
  if (neverStored(`${effect.input.text}\n${effect.input.excerpt}`)) return { status: 'refused' };
  const { against } = effect.input;
  if (against && aboutYou.active(account).some((row) => row.id === against.id)) {
    const asked = proposals.addFromDream(job.botId, account, {
      text: effect.input.text,
      category: effect.input.category,
      quote: effect.input.excerpt,
      source: { chatId: job.chatId, noteId: note.id, revision: note.revision },
      against,
    });
    return asked.added ? { status: 'proposed', id: asked.id } : { status: asked.reason };
  }
  return saveForPerson(() =>
    aboutYou.remember(account, {
      text: effect.input.text,
      category: effect.input.category,
      origin: 'note',
      botId: job.botId,
      quote: effect.input.excerpt,
      note: effect.note,
    }),
  );
}

export function markNotesRead(
  dream: Dream,
  botId: string,
  { noteReads = [], promotions = [] }: Pick<DreamReport, 'noteReads' | 'promotions'>,
) {
  const unasked = new Set(
    promotions.filter((row) => row.status === 'full').map((row) => row.noteId),
  );
  const write = dream.db.prepare(
    'INSERT INTO dream_note_reads(botId,noteId,revision,readAt,reader) VALUES (?,?,?,?,?) ON CONFLICT(botId,noteId) DO UPDATE SET revision=excluded.revision, readAt=excluded.readAt, reader=excluded.reader',
  );
  for (const read of noteReads)
    if (!unasked.has(read.id))
      write.run(botId, read.id, read.revision, dream.now(), PROMOTION_READER);
}
