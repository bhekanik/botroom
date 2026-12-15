import { nextOccurrence } from './next-occurrence.ts';
import { isEvent } from './schedule-spec.ts';
import type { Automation } from './automation.ts';
import type { Schedule } from './schedule-records.ts';

export function snoozeSchedule(automation: Automation, id: string, minutes: number): Schedule {
  if (!Number.isSafeInteger(minutes) || minutes < 5 || minutes > 720)
    throw new Error('Choose a snooze between 5 and 720 minutes.');
  const existing = automation.list().find((s) => s.id === id);
  if (!existing) throw new Error('That schedule was not found.');
  if (isEvent(existing.spec)) throw new Error('Watches cannot be snoozed.');
  if (!existing.enabled) throw new Error('Resume this schedule before snoozing it.');
  const base = Math.max(automation.now(), existing.nextDue ?? automation.now());
  const nextDue = base + minutes * 60_000;
  automation.patchSchedule(id, { nextDue });
  automation.moveOccurrences('cancel', 'scheduleId=?', [id]);
  const updated = automation.list().find((s) => s.id === id)!;
  automation.onChanged?.(updated);
  return updated;
}

export function skipNextSchedule(automation: Automation, id: string): Schedule {
  const existing = automation.list().find((s) => s.id === id);
  if (!existing) throw new Error('That schedule was not found.');
  if (isEvent(existing.spec)) throw new Error('Watches cannot be skipped.');
  if (!existing.enabled) throw new Error('Resume this schedule before skipping a run.');
  const after = Math.max(automation.now(), existing.nextDue ?? automation.now());
  const nextDue =
    existing.spec.type === 'once' ? null : nextOccurrence(existing.spec, after + 1_000);
  automation.patchSchedule(id, { nextDue, enabled: nextDue === null ? 0 : 1 });
  automation.moveOccurrences('cancel', 'scheduleId=?', [id]);
  const updated = automation.list().find((s) => s.id === id)!;
  automation.onChanged?.(updated);
  return updated;
}
