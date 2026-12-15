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
  upperCallAt: number;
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

type CallTranscriptRow = {
  id: string;
  botName: string;
  trigger: string;
  reason: string | null;
  createdAt: number;
  answeredAt: number | null;
  endedAt: number | null;
  transcriptJson: string;
};

type ParsedCallTurn = {
  role?: string;
  text?: string;
};

function formatCallDuration(startedAt: number, endedAt: number | null): string {
  if (!endedAt || endedAt <= startedAt) return '';
  const totalSeconds = Math.max(1, Math.round((endedAt - startedAt) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? ` (${minutes}m ${seconds}s)` : ` (${seconds}s)`;
}

function readCallRows(
  dream: Dream,
  chatId: string,
  afterCallAt: number,
  limit: number,
): CallTranscriptRow[] {
  if (limit <= 0) return [];
  const exists = dream.db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='calls'")
    .get();
  if (!exists) return [];
  const cols = (dream.db.prepare('PRAGMA table_info(calls)').all() as { name: string }[]).map(
    (c) => c.name,
  );
  if (!cols.includes('transcriptJson')) return [];
  return dream.db
    .prepare(
      `SELECT id, botName, trigger, reason, createdAt, answeredAt, endedAt, transcriptJson
       FROM calls
       WHERE chatId=? AND status='ended' AND transcriptJson IS NOT NULL AND COALESCE(endedAt, createdAt)>?
       ORDER BY COALESCE(endedAt, createdAt) ASC LIMIT ?`,
    )
    .all(chatId, afterCallAt, limit) as CallTranscriptRow[];
}

function formatCallTranscript(row: CallTranscriptRow): { body: string; said: string } {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(row.transcriptJson);
  } catch {
    return { body: '', said: '' };
  }
  if (!Array.isArray(parsed)) return { body: '', said: '' };
  const botLabel = row.botName.trim() || 'Assistant';
  const lines: string[] = [];
  const callerLines: string[] = [];
  for (const item of parsed as ParsedCallTurn[]) {
    const text = typeof item?.text === 'string' ? item.text.trim() : '';
    if (!text) continue;
    if (item.role === 'user') {
      lines.push(`Caller: ${text}`);
      callerLines.push(text);
    } else {
      lines.push(`${botLabel}: ${text}`);
    }
  }
  if (lines.length === 0) return { body: '', said: '' };
  const duration = formatCallDuration(row.answeredAt ?? row.createdAt, row.endedAt);
  const header = `Phone call transcript${duration}:`;
  const full = `${header}\n${lines.join('\n')}`.slice(0, BODY_LIMIT);
  const said = callerLines.join('\n').slice(0, BODY_LIMIT);
  return { body: full, said };
}

export function readRecord(
  dream: Dream,
  botId: string,
  chatId: string,
  after: number,
  room: Room,
  report: Pick<DreamReport, 'covered' | 'skipped'>,
  afterCallAt = 0,
): RecordRead {
  const read: RecordRead = {
    sources: [],
    upper: after,
    upperCallAt: afterCallAt,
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
  const calls = readCallRows(dream, chatId, afterCallAt, Math.max(0, room.rows - read.rows));
  for (const call of calls) {
    const stamp = call.endedAt ?? call.createdAt;
    const { body, said } = formatCallTranscript(call);
    const source = { chatId, entryId: `call:${call.id}`, timestamp: stamp };
    const key = { ...source, hash: hash({ id: source.entryId, body }) };
    if (!body) {
      read.upperCallAt = Math.max(read.upperCallAt, stamp);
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
      read.upperCallAt = Math.max(read.upperCallAt, stamp);
      continue;
    }
    read.upperCallAt = Math.max(read.upperCallAt, stamp);
    read.rows++;
    read.chars += body.length;
    read.sources.push({ ...source, body, said, record: 'call' });
    report.covered.push(key);
  }
  return read;
}

export const withRecord = (next: object | null, seq: number, callAt = 0) => {
  const extra: Record<string, number> = {};
  if (seq > 0) extra._recordSeq = seq;
  if (callAt > 0) extra._callAt = callAt;
  return Object.keys(extra).length > 0 ? { ...next, ...extra } : next;
};
