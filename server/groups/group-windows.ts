import type { DatabaseSync } from 'node:sqlite';
import { GROUP_LIMITS } from './group-records.ts';

export type WindowLine = { id: string; at: number; line: string };
export type GroupWindowIds = { total: number; shown: string[]; leftOut: string[] };
export type GroupNoteRef = { id: string; title: string };
export type GroupRunWindow = GroupWindowIds & {
  queueId: number;
  groupId: string;
  botId: string;
  account: string;
  notes: GroupNoteRef[];
};

type WindowRow = {
  queueId: number;
  groupId: string;
  botId: string;
  total: number;
  shownJson: string;
  leftOutJson: string;
  account: string;
};

export const GROUP_MEMORY_WITHHELD = Object.freeze([
  'About you',
  'Constraints',
  'Recent-work briefs',
  'Open work and watches',
  'Goals and checklists',
  'Memory and skill proposals',
  'Notes that someone here can’t see',
]);

export const GROUP_WINDOW_LISTED_LEFT_OUT = 50;
export const GROUP_WINDOW_LEFT_OUT_TEXT = 240;

export function capWindow(lines: WindowLine[]): { kept: WindowLine[]; leftOut: WindowLine[] } {
  const kept: WindowLine[] = [];
  let size = 0;
  for (const line of [...lines].reverse()) {
    if (
      kept.length >= GROUP_LIMITS.digestMessages ||
      size + line.line.length > GROUP_LIMITS.digestCharacters
    )
      break;
    kept.unshift(line);
    size += line.line.length;
  }
  return { kept, leftOut: lines.slice(0, lines.length - kept.length) };
}

export class GroupWindows {
  declare db: DatabaseSync;
  declare now: () => number;
  constructor(db: DatabaseSync, now: () => number) {
    this.db = db;
    this.now = now;
  }

  record(queueId: number, groupId: string, botId: string, window: GroupWindowIds): void {
    this.db
      .prepare(
        `INSERT INTO group_windows(queueId,groupId,botId,total,shownJson,leftOutJson,created) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(queueId) DO UPDATE SET total=excluded.total, shownJson=excluded.shownJson, leftOutJson=excluded.leftOutJson, created=excluded.created`,
      )
      .run(
        queueId,
        groupId,
        botId,
        window.total,
        JSON.stringify(window.shown),
        JSON.stringify(window.leftOut),
        this.now(),
      );
  }

  recordNotes(runId: string, notes: GroupNoteRef[]): void {
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO group_window_notes(runId,noteId,title) VALUES (?,?,?)',
    );
    for (const note of notes) insert.run(runId, note.id, note.title);
  }

  runsOf(groupId: string): Set<string> {
    const rows = this.db
      .prepare(
        `SELECT i.runId FROM group_run_inputs i JOIN group_windows w ON w.queueId=i.queueId WHERE w.groupId=?`,
      )
      .all(groupId) as { runId: string }[];
    return new Set(rows.map((row) => row.runId));
  }

  forRun(runId: string): GroupRunWindow | null {
    const row = this.db
      .prepare(
        `SELECT w.*, q.account FROM group_windows w JOIN group_run_inputs i ON i.queueId=w.queueId
         JOIN group_queue q ON q.id=w.queueId WHERE i.runId=?`,
      )
      .get(runId) as WindowRow | undefined;
    if (!row) return null;
    const notes = this.db
      .prepare('SELECT noteId AS id, title FROM group_window_notes WHERE runId=? ORDER BY rowid')
      .all(runId) as GroupNoteRef[];
    return {
      queueId: row.queueId,
      groupId: row.groupId,
      botId: row.botId,
      account: row.account,
      total: row.total,
      shown: JSON.parse(row.shownJson) as string[],
      leftOut: JSON.parse(row.leftOutJson) as string[],
      notes,
    };
  }
}
