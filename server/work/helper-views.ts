import type { DatabaseSync } from 'node:sqlite';
import type { HelperEnvelope, HelperFinding } from './helper-reports.ts';
import type { HelperRunRow } from './helper-run-records.ts';
import { modelOf } from './helper-context.ts';

const GROUPS_PER_CHAT = 20;

export type HelperGroupView = {
  id: string;
  status: string;
  goal: string;
  model: string | null;
  startedAt: number;
  endedAt: number | null;
  report: {
    summary: string;
    findings: HelperFinding[];
    limitations: string[];
  } | null;
};

type GroupRow = Pick<
  HelperRunRow,
  'id' | 'status' | 'goal' | 'startedAt' | 'endedAt' | 'resultJson' | 'modelJson'
>;

function reportOf(row: GroupRow): HelperGroupView['report'] {
  if (!row.resultJson) return null;
  try {
    const envelope = JSON.parse(row.resultJson) as Partial<HelperEnvelope>;
    return {
      summary: typeof envelope.summary === 'string' ? envelope.summary : '',
      findings: Array.isArray(envelope.findings) ? envelope.findings : [],
      limitations: Array.isArray(envelope.limitations) ? envelope.limitations : [],
    };
  } catch {
    return null;
  }
}

export function helperGroups(db: DatabaseSync, askingChatId: string, account: string) {
  const rows = db
    .prepare(
      `SELECT h.id, h.status, h.goal, h.startedAt, h.endedAt, h.resultJson, h.modelJson
      FROM helper_runs h JOIN runs r ON r.id=h.parentRunId
      WHERE r.chatId=? AND h.requester=? ORDER BY h.createdAt DESC, h.rowid DESC LIMIT ?`,
    )
    .all(askingChatId, account, GROUPS_PER_CHAT) as GroupRow[];
  return rows.reverse().map((row): HelperGroupView => ({
    id: row.id,
    status: row.status,
    goal: row.goal,
    model: modelOf(row)?.name ?? null,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    report: reportOf(row),
  }));
}

export function steerableHelper(
  db: DatabaseSync,
  {
    helperRunId,
    askingChatId,
    account,
  }: { helperRunId: string; askingChatId: string; account: string },
): Pick<HelperRunRow, 'id' | 'childChatId' | 'goal'> | null {
  return (
    (db
      .prepare(
        `SELECT h.id, h.childChatId, h.goal FROM helper_runs h JOIN runs r ON r.id=h.parentRunId
        WHERE h.id=? AND r.chatId=? AND h.requester=? AND h.status='running' AND h.mode<>'work_held'`,
      )
      .get(helperRunId, askingChatId, account) as
      | Pick<HelperRunRow, 'id' | 'childChatId' | 'goal'>
      | undefined) ?? null
  );
}

export function runningHelpersOf(db: DatabaseSync, askingChatId: string, account: string) {
  return db
    .prepare(
      `SELECT h.id, h.goal FROM helper_runs h JOIN runs r ON r.id=h.parentRunId
      WHERE r.chatId=? AND h.requester=? AND h.status='running' AND h.mode<>'work_held' ORDER BY h.createdAt, h.rowid`,
    )
    .all(askingChatId, account) as Pick<HelperRunRow, 'id' | 'goal'>[];
}
