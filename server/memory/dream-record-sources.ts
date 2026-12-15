import { journalText } from '../store/index.ts';
import { safeExcerpt } from '../models/index.ts';
import { sensitive } from '../trust/index.ts';
import { hash } from './dream-encoding.ts';
import type { DreamRecordKind, DreamReport, DreamSourceText } from './dream-records.ts';
import type { Dream } from './dream.ts';

export const RECORD_ROWS = 64;
export const RECORD_CHARS = 12000;

type JournalRow = {
  id: string;
  seq: number;
  kind: string;
  authorKind: string;
  artifactId: string | null;
  workItemId: string | null;
  payloadJson: string;
  createdAt: number;
};
type Room = { rows: number; chars: number };
export type RecordRead = {
  sources: DreamSourceText[];
  upper: number;
  rows: number;
  chars: number;
};

const BODY_LIMIT = 4000;
const kindOf = (row: JournalRow): DreamRecordKind =>
  row.artifactId ? 'file' : row.kind === 'helper_result' ? 'helper' : 'outcome';

function describe(dream: Dream, row: JournalRow): string {
  let payload: unknown = null;
  try {
    payload = JSON.parse(row.payloadJson);
  } catch {
    payload = null;
  }
  const lines = [
    row.kind === 'recap'
      ? String((payload as { text?: unknown } | null)?.text ?? '')
      : journalText(row.kind, payload),
  ];
  if (row.artifactId) {
    const file = dream.db.prepare('SELECT name FROM artifacts WHERE id=?').get(row.artifactId) as
      | { name: string }
      | undefined;
    if (file) lines.unshift(`File the bot made: ${file.name}`);
  }
  if (row.workItemId) {
    const item = dream.db
      .prepare('SELECT title,status,lastOutcome FROM work_items WHERE id=?')
      .get(row.workItemId) as
      | { title: string; status: string; lastOutcome: string | null }
      | undefined;
    if (item)
      lines.push(
        `Work item: ${item.title} (${item.status}${item.lastOutcome ? `, last outcome ${item.lastOutcome}` : ''})`,
      );
  }
  return lines
    .filter((line) => line.trim())
    .join('\n')
    .trim();
}

function recapRow(dream: Dream, chatId: string, after: number): JournalRow | null {
  const exists = dream.db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_recaps'")
    .get();
  if (!exists) return null;
  const recap = dream.db
    .prepare('SELECT upToEntryId,recap FROM conversation_recaps WHERE chatId=?')
    .get(chatId) as { upToEntryId: string; recap: string } | undefined;
  if (!recap?.recap.trim()) return null;
  const anchor = dream.db
    .prepare(
      'SELECT id,seq,kind,authorKind,artifactId,workItemId,createdAt FROM journal_entries WHERE chatId=? AND piEntryId=?',
    )
    .get(chatId, recap.upToEntryId) as Omit<JournalRow, 'payloadJson'> | undefined;
  if (!anchor || anchor.seq <= after) return null;
  return {
    ...anchor,
    kind: 'recap',
    payloadJson: JSON.stringify({ text: recap.recap }),
  };
}

export function readRecord(
  dream: Dream,
  botId: string,
  chatId: string,
  after: number,
  room: Room,
  report: Pick<DreamReport, 'covered' | 'skipped'>,
): RecordRead {
  const read: RecordRead = {
    sources: [],
    upper: after,
    rows: 0,
    chars: 0,
  };
  if (room.rows <= 0 || room.chars <= 0) return read;
  const rows = dream.db
    .prepare(
      `SELECT id,seq,kind,authorKind,artifactId,workItemId,payloadJson,createdAt FROM journal_entries
       WHERE chatId=? AND seq>? AND authorKind<>'person'
         AND (kind IN ('outcome','helper_result') OR artifactId IS NOT NULL)
       ORDER BY seq LIMIT ?`,
    )
    .all(chatId, after, room.rows) as JournalRow[];
  const recap = recapRow(dream, chatId, after);
  if (recap && rows.length < room.rows) rows.push(recap);
  for (const row of rows) {
    const body = describe(dream, row);
    const source = { chatId, entryId: row.id, timestamp: row.createdAt };
    const key = { ...source, hash: hash({ id: row.id, body }) };
    if (!body) {
      read.upper = Math.max(read.upper, row.seq);
      continue;
    }
    if (
      body.length > BODY_LIMIT ||
      body.length > room.chars - read.chars ||
      sensitive(body) ||
      safeExcerpt(body) === null ||
      dream.suppressed(botId, source, body)
    ) {
      report.skipped.push({ ...key, reason: 'sensitive, suppressed or input bound' });
      if (body.length <= BODY_LIMIT && body.length > room.chars - read.chars) break;
      read.upper = Math.max(read.upper, row.seq);
      continue;
    }
    read.upper = Math.max(read.upper, row.seq);
    read.rows++;
    read.chars += body.length;
    read.sources.push({ ...source, body, record: row.kind === 'recap' ? 'recap' : kindOf(row) });
    report.covered.push(key);
  }
  return read;
}

export const withRecord = (next: object | null, seq: number) =>
  seq > 0 ? { ...next, _recordSeq: seq } : next;
