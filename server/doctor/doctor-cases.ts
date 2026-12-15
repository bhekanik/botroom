import type { SQLInputValue } from 'node:sqlite';
import { WORKSPACE_OWNER } from '../access/index.ts';
import type { Doctor } from './doctor.ts';

const ACTION_ID = /^doctor-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-([1-9])$/;

const rule = <const From extends readonly string[], const To extends readonly string[]>(
  from: From,
  to: To,
) => Object.freeze({ from: Object.freeze(from), to: Object.freeze(to) });
export const caseTransitions = Object.freeze({
  discover: rule([], ['waiting', 'not_retried']),
  openClosed: rule([], ['superseded']),
  resume: rule(['off'], ['waiting']),
  claim: rule(['waiting'], ['retrying']),
  defer: rule(['waiting'], ['waiting']),
  requeue: rule(['retrying'], ['waiting']),
  reattach: rule(['retrying'], ['retrying']),
  fail: rule(['retrying'], ['waiting']),
  end: rule(
    ['waiting', 'retrying'],
    ['healed', 'stopped', 'gave_up', 'superseded', 'not_retried', 'off', 'skipped'],
  ),
  switchOff: rule(['waiting'], ['off']),
  supersedeCut: rule(['not_retried'], ['superseded']),
  judgeClose: rule(['gave_up'], ['superseded']),
});
export type CaseEvent = keyof typeof caseTransitions;
export type CaseStatus = (typeof caseTransitions)[CaseEvent]['to'][number];
type CaseRule = {
  readonly from: readonly (CaseStatus | null)[];
  readonly to: readonly CaseStatus[];
};
export type DoctorCaseRow = {
  id: string;
  chatId: string;
  account: string;
  status: CaseStatus;
  kind: string;
  attempts: number;
  nextAt: number | null;
  runId: string;
  reason: string | null;
  created: number;
  updated: number;
  provider: string | null;
};
export type NewCase = Pick<
  DoctorCaseRow,
  'id' | 'chatId' | 'account' | 'status' | 'kind' | 'runId'
> &
  Partial<Pick<DoctorCaseRow, 'nextAt' | 'reason' | 'provider'>>;
export type CaseFields = Partial<
  Pick<DoctorCaseRow, 'status' | 'kind' | 'attempts' | 'nextAt' | 'runId' | 'reason' | 'provider'>
>;
export type EventDetail = Record<string, SQLInputValue | boolean | undefined>;
export type CaseEnd = [status: CaseStatus, reason?: string | null, detail?: EventDetail];

function decideCase(
  event: CaseEvent,
  from: CaseStatus | null,
  to: CaseStatus,
): 'applied' | 'ignored' | 'refused' {
  const found: CaseRule | null = Object.hasOwn(caseTransitions, event)
    ? caseTransitions[event]
    : null;
  if (!found || !found.to.includes(to)) return 'refused';
  return (found.from.length ? found.from.includes(from) : from === null) ? 'applied' : 'ignored';
}
export const marks = (list: readonly unknown[]) => list.map(() => '?').join(',');

export function event(
  doctor: Doctor,
  caseId: string | null,
  account: string,
  type: string,
  detail: EventDetail = {},
): void {
  doctor.db
    .prepare('INSERT INTO doctor_events(caseId, account, at, type, detail) VALUES (?,?,?,?,?)')
    .run(caseId, account, doctor.now(), type, JSON.stringify(detail));
  doctor.changed(caseId ? (doctor.row(caseId)?.chatId ?? null) : null, account);
}

export function open(
  doctor: Doctor,
  event: CaseEvent,
  {
    id,
    chatId,
    account,
    status,
    kind,
    nextAt = null,
    runId,
    reason = null,
    provider = null,
  }: NewCase,
  at: number,
): boolean {
  if (decideCase(event, null, status) !== 'applied') return false;
  return !!doctor.db
    .prepare(
      'INSERT OR IGNORE INTO doctor_cases(id, chatId, account, status, kind, attempts, nextAt, runId, reason, created, updated, provider) VALUES (?,?,?,?,?,0,?,?,?,?,?,?)',
    )
    .run(id, chatId, account, status, kind, nextAt, runId, reason, at, at, provider).changes;
}

export function change(
  doctor: Doctor,
  row: DoctorCaseRow,
  event: CaseEvent,
  fields: CaseFields,
  type: string,
  detail: EventDetail = {},
): boolean {
  const { from = [], to = [] }: Partial<CaseRule> = Object.hasOwn(caseTransitions, event)
    ? caseTransitions[event]
    : {};
  if (!from.length || !to.includes(fields.status ?? row.status)) return false;
  const keys = Object.keys(fields) as (keyof CaseFields)[];
  return doctor.tx(() => {
    const result = doctor.db
      .prepare(
        `UPDATE doctor_cases SET ${keys.map((key) => `${key}=?`).join(', ')}, updated=? WHERE id=? AND status IN (${from.map(() => '?').join(',')})`,
      )
      .run(...keys.map((key) => fields[key] as SQLInputValue), doctor.now(), row.id, ...from);
    if (!result.changes) return false;
    doctor.event(row.id, row.account, type, detail);
    return true;
  });
}

export function schedule(
  doctor: Doctor,
  row: DoctorCaseRow,
  event: CaseEvent,
  fields: CaseFields,
  type: string,
  detail: EventDetail,
  nextAt: number,
  attempt: number,
): boolean {
  return doctor.tx(() => {
    if (!doctor.change(row, event, { ...fields, status: 'waiting', nextAt }, type, detail))
      return false;
    doctor.event(row.id, row.account, 'scheduled', { due: nextAt, attempt });
    return true;
  });
}

export function end(
  doctor: Doctor,
  id: string,
  status: CaseStatus,
  reason: string | null = null,
  detail: EventDetail = {},
): boolean {
  const row = doctor.row(id);
  if (!row) return false;
  const done = doctor.change(
    row,
    'end',
    { status, reason, nextAt: null },
    status === 'off' ? 'switched_off' : status,
    { ...(reason ? { reason } : {}), attempts: row.attempts, ...detail },
  );
  return done;
}

export function skip(doctor: Doctor, account: string, chatId: string, actionId: unknown) {
  if (account !== WORKSPACE_OWNER) throw new Error('Not found.');
  const match =
    typeof actionId === 'string' && actionId.length <= 160 ? ACTION_ID.exec(actionId) : null;
  const row = match ? doctor.row(match[1]!) : null;
  if (!row || row.chatId !== chatId) throw new Error('There is no retry to cancel here.');
  if (row.account !== account) throw new Error('Only the person who sent this can change it.');
  if (row.status === 'skipped') return { skipped: true, replayed: true };
  if (row.status !== 'waiting' || doctor.actionIdOf(row) !== actionId)
    throw new Error('Botroom has already moved on from that retry.');
  doctor.end(row.id, 'skipped', 'declined', { by: account });
  return { skipped: true };
}
