import { required } from '../../access/index.ts';
import { nextOccurrence } from './next-occurrence.ts';
import { planScheduleWrite } from './schedule-lifecycle.ts';
import { isEvent, normalizeSpec } from './schedule-spec.ts';
import type { Automation } from './automation.ts';
import type {
  ArrivalWatchCheck,
  ScheduleLocation,
  ScheduleRow,
  ScheduleState,
  ScheduleStateInput,
} from './schedule-records.ts';
import type { ArrivalWatchSpec } from './schedule-spec.ts';

type ScheduleStateOwner = Pick<
  Automation,
  | 'db'
  | 'now'
  | 'list'
  | 'locate'
  | 'revision'
  | 'store'
  | 'state'
  | 'write'
  | 'onChanged'
  | 'checkArrivalWatch'
  | 'requester'
  | 'preview'
  | 'authorize'
  | 'patchSchedule'
  | 'moveOccurrences'
>;

export function locate(automation: ScheduleStateOwner, id: unknown): ScheduleLocation | null {
  if (typeof id !== 'string') return null;
  return (
    (automation.db
      .prepare(
        "SELECT id,botId,chatId,json_extract(spec,'$.type') AS type,0 AS deleted FROM schedules WHERE id=?",
      )
      .get(id) as ScheduleLocation | undefined) ??
    (automation.db
      .prepare(
        "SELECT id,botId,chatId,json_extract(json_extract(row,'$.spec'),'$.type') AS type,1 AS deleted FROM schedule_trash WHERE id=?",
      )
      .get(id) as ScheduleLocation | undefined) ??
    null
  );
}

export function revision(automation: ScheduleStateOwner, id: string): number {
  return (
    (
      automation.db
        .prepare('SELECT MAX(id) AS revision FROM preference_audit WHERE setting=?')
        .get(`schedule:${id}`) as { revision: number | null }
    ).revision || 0
  );
}

export function approvedPrompt(
  automation: ScheduleStateOwner,
  occurrenceId: string,
): string | null {
  return (
    (
      automation.db
        .prepare(
          'SELECT s.prompt FROM schedule_occurrences o JOIN schedules s ON s.id=o.scheduleId WHERE o.id=?',
        )
        .get(occurrenceId) as Pick<ScheduleRow, 'prompt'> | undefined
    )?.prompt ?? null
  );
}

export function state(automation: ScheduleStateOwner, id: string): ScheduleState | null {
  const row = automation.db
    .prepare('SELECT prompt,spec,enabled FROM schedules WHERE id=?')
    .get(id) as Pick<ScheduleRow, 'prompt' | 'spec' | 'enabled'> | undefined;
  return row
    ? { prompt: row.prompt, spec: JSON.parse(row.spec), enabled: row.enabled === 1 }
    : null;
}

export function setState(
  automation: ScheduleStateOwner,
  id: string,
  next: ScheduleStateInput | null,
  {
    expectedRevision,
    actor = 'human',
    reviewed = actor !== 'bot',
    standing = false,
  }: { expectedRevision?: number; actor?: string; reviewed?: boolean; standing?: boolean } = {},
) {
  if (!automation.locate(id)) throw new Error('Schedule not found.');
  if (expectedRevision !== undefined && expectedRevision !== automation.revision(id))
    throw Object.assign(new Error('This schedule changed since you opened it. Review it again.'), {
      status: 409,
    });
  if (next !== null) {
    if (
      !next ||
      typeof next !== 'object' ||
      Array.isArray(next) ||
      typeof next.enabled !== 'boolean'
    )
      throw new Error('Send the schedule as {prompt, spec, enabled}.');
    next = {
      prompt: required(next.prompt, 'Scheduled prompt', 16000),
      spec: normalizeSpec(next.spec),
      enabled: next.enabled,
    };
  }
  return automation.store.changePreference(
    `schedule:${id}`,
    next as ScheduleState | null,
    () => automation.state(id),
    (value) => automation.write(id, value, reviewed, standing),
    { expectedRevision, actor },
  );
}

export function sameState(
  automation: ScheduleStateOwner,
  id: string,
  next: ScheduleStateInput,
): boolean {
  let spec;
  try {
    spec = normalizeSpec(next.spec);
  } catch {
    return false;
  }
  return (
    JSON.stringify(automation.state(id)) ===
    JSON.stringify({ prompt: next.prompt, spec, enabled: next.enabled })
  );
}

export function write(
  automation: ScheduleStateOwner,
  id: string,
  next: ScheduleState | null,
  reviewed: boolean | undefined,
  standing = false,
): void {
  const cancelPending = () => automation.moveOccurrences('cancel', 'scheduleId=?', [id]);
  let row = automation.db.prepare('SELECT * FROM schedules WHERE id=?').get(id) as
    | ScheduleRow
    | undefined;
  if (next === null) {
    if (!row) throw new Error('Schedule not found.');
    automation.db
      .prepare('INSERT OR REPLACE INTO schedule_trash VALUES (?,?,?,?,?)')
      .run(id, row.botId, row.chatId, JSON.stringify(row), automation.now());
    automation.db.prepare('DELETE FROM schedules WHERE id=?').run(id);
    cancelPending();
    automation.onChanged?.(null, id);
    return;
  }
  if (!row) {
    const trashed = automation.db.prepare('SELECT row FROM schedule_trash WHERE id=?').get(id) as
      | { row: string }
      | undefined;
    if (!trashed) throw new Error('Schedule not found.');
    if (
      (automation.db.prepare('SELECT COUNT(*) AS n FROM schedules').get() as { n: number }).n >= 100
    )
      throw new Error('Schedule limit reached.');
    row = { ...JSON.parse(trashed.row), enabled: 0 } as ScheduleRow;
    if (JSON.parse(row.spec).type === 'arrival_watch' && next.enabled)
      (automation.checkArrivalWatch as ArrivalWatchCheck)(
        row.chatId,
        JSON.parse(row.spec) as ArrivalWatchSpec,
        automation.requester(id),
        id,
      );
    automation.db
      .prepare(
        'INSERT INTO schedules(id,botId,chatId,prompt,spec,nextDue,enabled,lastDay) VALUES (?,?,?,?,?,?,0,?)',
      )
      .run(id, row.botId, row.chatId, row.prompt, row.spec, row.nextDue, row.lastDay);
    automation.db.prepare('DELETE FROM schedule_trash WHERE id=?').run(id);
  }
  const old = JSON.parse(row.spec);
  const onlyStanding =
    standing &&
    old.type === 'arrival_watch' &&
    next.prompt === row.prompt &&
    JSON.stringify({ ...next.spec, standing: undefined }) ===
      JSON.stringify({ ...old, standing: undefined });
  if (
    (old.type === 'arrival_watch' || next.spec.type === 'arrival_watch') &&
    (JSON.stringify(next.spec) !== row.spec || next.prompt !== row.prompt) &&
    !onlyStanding
  )
    throw new Error(
      'Pause or remove this watch. To watch something else or change the cadence, approve a new watch.',
    );
  const event = isEvent(next.spec);
  const upcoming = event ? null : (automation.preview(next.spec)[0] ?? null);
  const plan = planScheduleWrite({
    specChanged: JSON.stringify(next.spec) !== row.spec,
    wasEnabled: row.enabled === 1,
    wantEnabled: next.enabled,
    event,
    hasFuture: upcoming !== null,
  });
  if (plan.refuse) throw new Error('Schedule must have a future occurrence.');
  if (plan.enabled && row.enabled !== 1 && next.spec.type === 'arrival_watch')
    (automation.checkArrivalWatch as ArrivalWatchCheck)(
      row.chatId,
      next.spec,
      automation.requester(id),
      id,
    );
  if (plan.authorize) automation.authorize(row.chatId, reviewed);
  const nextDue =
    plan.due === 'none'
      ? null
      : plan.due === 'upcoming'
        ? upcoming
        : plan.due === 'resume'
          ? nextOccurrence(next.spec, automation.now(), row.lastDay)
          : row.nextDue;
  automation.patchSchedule(id, {
    prompt: next.prompt,
    spec: JSON.stringify(next.spec),
    enabled: plan.enabled ? 1 : 0,
    nextDue,
    lastDay: plan.resetDay ? '' : row.lastDay,
  });
  if (plan.cancelPending) cancelPending();
  const changed = automation.list().find((s) => s.id === id);
  automation.onChanged?.(changed);
}
