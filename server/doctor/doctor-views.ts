import { describeFailureKind } from '../models/index.ts';
import { resolveFace } from '../bots/index.ts';
import { chatLabel } from '../conversation/index.ts';
import { LATEST_RUN_IDS } from '../store/index.ts';
import type { ChatRow, RunRow } from '../store/index.ts';
import { MAX_ATTEMPTS } from './doctor-ladder.ts';
import type { CaseStatus, DoctorCaseRow, EventDetail } from './doctor-cases.ts';
import { CLOSED_CASE_DAYS } from './doctor-retention.ts';
import type { Doctor } from './doctor.ts';

const SHOWN = new Set(['waiting', 'retrying', 'gave_up', 'not_retried']);
const STATUS_FILTERS = Object.freeze({
  waiting: ['waiting', 'retrying'],
  healed: ['healed'],
  gave_up: ['gave_up'],
  not_retried: ['not_retried'],
  judged: null,
} satisfies Record<string, CaseStatus[] | null>);
export const SUMMARY_DAYS = 7;
const PAGE_SIZE = 30;
export type CaseView = ReturnType<typeof caseView>;
type EventRow = { id: number; at: number; type: string; detail: string };

export function casesByLatestRun(doctor: Doctor): Map<string, DoctorCaseRow> {
  const rows = doctor.db
    .prepare(
      `SELECT * FROM doctor_cases WHERE runId IN (${LATEST_RUN_IDS}) ORDER BY updated DESC, rowid DESC`,
    )
    .all() as DoctorCaseRow[];
  const byRun = new Map<string, DoctorCaseRow>();
  for (const row of rows) if (!byRun.has(row.runId)) byRun.set(row.runId, row);
  return byRun;
}

export function view(
  doctor: Doctor,
  chat: { id: string },
  account: string,
  latest?: RunRow | null,
  cases?: ReadonlyMap<string, DoctorCaseRow>,
) {
  const run = latest === undefined ? doctor.store.latestRun(chat.id) : latest;
  if (!run) return null;
  const row = cases
    ? cases.get(run.id)
    : (doctor.db
        .prepare(
          'SELECT * FROM doctor_cases WHERE runId=? ORDER BY updated DESC, rowid DESC LIMIT 1',
        )
        .get(run.id) as DoctorCaseRow | undefined);
  if (!row || row.account !== account || !SHOWN.has(row.status)) return null;
  return {
    status: row.status,
    attempts: row.attempts,
    maxAttempts: MAX_ATTEMPTS,
    nextAt: row.status === 'waiting' ? row.nextAt : null,
    reason: row.reason ?? null,
    actionId: row.status === 'waiting' ? doctor.actionIdOf(row) : null,
  };
}

export function glance(doctor: Doctor) {
  const waiting = (
    doctor.db
      .prepare("SELECT COUNT(*) AS n FROM doctor_cases WHERE status IN ('waiting','retrying')")
      .get() as { n: number }
  ).n;
  const gaveUp =
    (
      doctor.db
        .prepare("SELECT MAX(updated) AS at FROM doctor_cases WHERE status='gave_up'")
        .get() as { at: number | null }
    ).at ?? null;
  return { waiting, lastGaveUpAt: gaveUp };
}

export function caseView(doctor: Doctor, row: DoctorCaseRow, account: string) {
  const visible = doctor.privacy.canSeeChat(account, row.chatId);
  let chat: ChatRow | null = null;
  try {
    chat = doctor.store.chat(row.chatId);
  } catch {}
  const bot = chat
    ? (doctor.db.prepare('SELECT id, name FROM bots WHERE id=?').get(chat.botId) as
        | { id: string; name: string }
        | undefined)
    : null;
  return {
    id: doctor.refOf(row.id),
    status: row.status,
    kind: row.kind,
    failure: describeFailureKind(row.kind, row.provider),
    reason: row.reason ?? null,
    attempts: row.attempts,
    maxAttempts: MAX_ATTEMPTS,
    nextAt: row.status === 'waiting' ? row.nextAt : null,
    created: row.created,
    updated: row.updated,
    mine: row.account === account,
    chat:
      visible && chat
        ? { id: chat.id, botId: chat.botId, title: chatLabel(doctor.store, doctor.groups, chat) }
        : null,
    private: !(visible && chat),
    bot: bot
      ? { id: bot.id, name: bot.name, ...resolveFace(bot.id, doctor.store.face(bot.id)) }
      : null,
    judgement: doctor.judge?.of(row.id, !(visible && chat)) ?? null,
  };
}

export function overview(
  doctor: Doctor,
  account: string,
  { status = null, cursor = null }: { status?: string | null; cursor?: string | null } = {},
) {
  if (status !== null && !Object.hasOwn(STATUS_FILTERS, status))
    throw new Error('Choose waiting, healed, gave_up, not_retried or judged.');
  if (cursor !== null && !/^\d{1,15}$/.test(cursor)) throw new Error('Unsupported cursor.');
  const states = status ? STATUS_FILTERS[status as keyof typeof STATUS_FILTERS] : null;
  const judged =
    status === 'judged'
      ? ' AND id IN (SELECT caseId FROM doctor_judgements WHERE caseId IS NOT NULL)'
      : '';
  const rows = doctor.db
    .prepare(
      `SELECT rowid AS position, * FROM doctor_cases WHERE (? IS NULL OR rowid<?)${states ? ` AND status IN (${states.map(() => '?').join(',')})` : ''}${judged} ORDER BY rowid DESC LIMIT ?`,
    )
    .all(
      cursor,
      cursor === null ? null : Number(cursor),
      ...(states ?? []),
      PAGE_SIZE + 1,
    ) as (DoctorCaseRow & { position: number })[];
  const since = doctor.now() - SUMMARY_DAYS * 86_400_000;
  const counts: Partial<Record<CaseStatus, number>> = Object.fromEntries(
    (
      doctor.db
        .prepare('SELECT status, COUNT(*) AS n FROM doctor_cases WHERE updated>=? GROUP BY status')
        .all(since) as { status: CaseStatus; n: number }[]
    ).map((row) => [row.status, row.n]),
  );
  const next =
    (
      doctor.db
        .prepare("SELECT MIN(nextAt) AS at FROM doctor_cases WHERE status='waiting'")
        .get() as { at: number | null }
    ).at ?? null;
  const audit = (
    doctor.db
      .prepare(
        "SELECT e.id, r.ref AS caseId, e.at, e.type, e.detail FROM doctor_events e LEFT JOIN doctor_case_refs r ON r.caseId=e.caseId WHERE e.type IN ('switch','skipped') ORDER BY e.id DESC LIMIT 30",
      )
      .all() as (EventRow & { caseId: string | null })[]
  ).map(({ detail, ...rest }) => ({ ...rest, ...(JSON.parse(detail) as EventDetail) }));
  return {
    settings: doctor.settings(),
    nightly: doctor.nightly?.view() ?? null,
    retention: { closedCaseDays: CLOSED_CASE_DAYS },
    heartbeat: { lastCheckAt: doctor.lastCheckAt, nextDueAt: next },
    summary: {
      days: SUMMARY_DAYS,
      healed: counts.healed ?? 0,
      waiting: (counts.waiting ?? 0) + (counts.retrying ?? 0),
      gave_up: counts.gave_up ?? 0,
      not_retried: counts.not_retried ?? 0,
    },
    cases: rows.slice(0, PAGE_SIZE).map((row) => doctor.caseView(row, account)),
    next: rows.length > PAGE_SIZE ? String(rows[PAGE_SIZE - 1]!.position) : null,
    audit,
  };
}

export function detail(doctor: Doctor, account: string, ref: unknown) {
  const row = doctor.rowByRef(ref);
  if (!row) throw new Error('Case not found.');
  const view = doctor.caseView(row, account);
  const events = (
    doctor.db
      .prepare('SELECT id, at, type, detail FROM doctor_events WHERE caseId=? ORDER BY id')
      .all(row.id) as EventRow[]
  ).map(({ detail, ...rest }) => {
    const data = JSON.parse(detail) as EventDetail;
    if (view.private) {
      delete data.runId;
      delete data.actionId;
    }
    if (rest.type === 'judged') {
      data.said = view.judgement?.reason ?? null;
      data.saidWithheld = !!view.judgement?.withheld;
    }
    if (
      rest.type === 'superseded' &&
      data.by &&
      (view.private || !doctor.privacy.canSeeChat(account, data.by))
    ) {
      delete data.by;
      delete data.runId;
    }
    return { ...rest, ...data };
  });
  return { case: view, events };
}
