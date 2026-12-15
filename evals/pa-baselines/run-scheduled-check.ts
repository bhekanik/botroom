import { setTimeout as delay } from 'node:timers/promises';
import type { Runtime } from '../../server/runtime/compose.ts';

export async function runScheduledCheck(runtime: Runtime, scheduleId: string) {
  const due = Date.now() - 1;
  runtime.store.db.prepare('UPDATE schedules SET nextDue=? WHERE id=?').run(due, scheduleId);
  await runtime.automation.tick();
  const until = Date.now() + 90000;
  let row;
  do {
    await delay(250);
    row = runtime.store.db
      .prepare(
        'SELECT d.status,d.reply,r.status as runStatus,o.outcome,o.reason,o.nextAction FROM schedule_runs s JOIN schedule_deliveries d USING(requestId) JOIN runs r ON r.id=d.runId LEFT JOIN run_outcomes o ON o.runId=r.id WHERE s.requestId=? ORDER BY d.rowid DESC LIMIT 1',
      )
      .get(`schedule-${scheduleId}-${due}`);
  } while (
    Date.now() < until &&
    !['quiet', 'delivered'].includes(String(row?.status)) &&
    row?.runStatus !== 'failed'
  );
  return row;
}
