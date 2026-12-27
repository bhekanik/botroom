import { dayAt, nextOccurrence } from './next-occurrence.ts';
import { advanceSchedule, occurrenceOpened, OCCURRENCE_EXPIRY_MS } from './schedule-lifecycle.ts';
import type { Automation } from './automation.ts';
import type { DueOccurrence, OccurrenceRow } from './schedule-records.ts';
import type { Timestamp } from '../units.ts';

type OccurrenceOwner = Pick<
  Automation,
  | 'closed'
  | 'busy'
  | 'rehearsal'
  | 'list'
  | 'now'
  | 'db'
  | 'patchSchedule'
  | 'moveOccurrences'
  | 'suppressedBy'
  | 'authorize'
  | 'requesters'
  | 'mayRun'
  | 'store'
  | 'submit'
>;

export async function tick(automation: OccurrenceOwner): Promise<void> {
  if (automation.closed || automation.busy || automation.rehearsal) return;
  automation.busy = true;
  try {
    for (const schedule of automation
      .list()
      .filter(
        (s) => s.enabled && (s.nextDue as Timestamp) <= automation.now() && s.nextDue !== null,
      )) {
      const id = `schedule-${schedule.id}-${schedule.nextDue}`;
      automation.db.exec('BEGIN IMMEDIATE');
      try {
        automation.db
          .prepare('INSERT OR IGNORE INTO schedule_occurrences VALUES (?,?,?,?,NULL)')
          .run(
            id,
            schedule.id,
            schedule.nextDue,
            occurrenceOpened(automation.now() - (schedule.nextDue as Timestamp)),
          );
        const day = dayAt(schedule.spec, schedule.nextDue as Timestamp);
        const next = nextOccurrence(schedule.spec, automation.now(), day);
        automation.patchSchedule(schedule.id, {
          nextDue: next,
          lastDay: day,
          enabled: advanceSchedule(next).enabled,
        });
        automation.db.exec('COMMIT');
      } catch (error) {
        automation.db.exec('ROLLBACK');
        throw error;
      }
    }
    automation.moveOccurrences('miss', 'due<?', [automation.now() - OCCURRENCE_EXPIRY_MS]);
    for (const { id } of automation.db
      .prepare(`WITH clock_occurrences AS (
        SELECT id,ROW_NUMBER() OVER (PARTITION BY scheduleId ORDER BY due DESC,id DESC) AS position
        FROM schedule_occurrences WHERE status='pending' AND instr(id, 'schedule-' || scheduleId || '-run-')<>1
      ) SELECT id FROM clock_occurrences WHERE position>1`)
      .all() as Pick<OccurrenceRow, 'id'>[])
      automation.moveOccurrences('miss', 'id=?', [id]);
    for (const listed of automation.db
      .prepare(
        "SELECT o.*,s.chatId,s.prompt FROM schedule_occurrences o JOIN schedules s ON s.id=o.scheduleId WHERE o.status='pending' ORDER BY o.due LIMIT 100",
      )
      .all() as DueOccurrence[]) {
      if (automation.closed) break;
      const occurrence = automation.db
        .prepare(
          "SELECT o.*,s.chatId,s.prompt FROM schedule_occurrences o JOIN schedules s ON s.id=o.scheduleId WHERE o.id=? AND o.status='pending'",
        )
        .get(listed.id) as DueOccurrence | undefined;
      if (!occurrence) continue;
      try {
        const rule = automation.suppressedBy(occurrence.scheduleId);
        if (rule) {
          automation.moveOccurrences('suppress', 'id=?', [occurrence.id], {
            error: `Your rule “${rule.text.slice(0, 200)}” says not to run this schedule.`,
          });
          continue;
        }
        automation.authorize(occurrence.chatId);
        const requester = automation.requesters?.schedule(occurrence.scheduleId) as string;
        if (
          typeof automation.mayRun === 'function' &&
          !automation.mayRun(requester, occurrence.chatId)
        ) {
          const why = 'The person who set this up can no longer use this chat.';
          automation.moveOccurrences('block', 'id=?', [occurrence.id], { error: why });
          automation.store.log(occurrence.chatId, 'schedule', `Skipped a scheduled task: ${why}`);
          continue;
        }
        await automation.submit(
          occurrence.chatId,
          `Scheduled task (existing permissions only):\n${occurrence.prompt}`,
          occurrence.id,
          requester,
          { scheduleId: occurrence.scheduleId },
        );
        automation.moveOccurrences('submit', 'id=?', [occurrence.id], { error: null });
      } catch (error) {
        automation.db
          .prepare('UPDATE schedule_occurrences SET error=? WHERE id=?')
          .run(String((error as Error).message).slice(0, 500), occurrence.id);
      }
    }
  } catch (error) {
    automation.store.log(
      null,
      'error',
      `Scheduler: ${String((error as Error).message).slice(0, 300)}`,
    );
  } finally {
    automation.busy = false;
  }
}
