import type { DatabaseSync } from 'node:sqlite';
import type { TrailStep } from './helper-run-records.ts';

export function blockHelper(
  db: DatabaseSync,
  now: number,
  childChatId: string,
  {
    tool,
    destination = null,
    reason = null,
  }: { tool: string; destination?: string | null; reason?: string | null },
): boolean {
  const where = destination ? ` to reach ${destination}` : '';
  const envelope = {
    status: 'blocked',
    reason: 'needs_person',
    summary: `The helper stopped: ${tool}${where} needs the person's approval, and a helper cannot ask for it.${reason ? ` Botroom said: ${reason}` : ''}`,
    findings: [],
    limitations: [`Nothing was read with ${tool}${where}.`],
    artifacts: [],
    proposals: [],
    nextAction: `If it is still needed, call ${tool} yourself here, so the person is asked in this conversation.`,
  };
  return (
    db
      .prepare(
        "UPDATE helper_runs SET status='blocked', errorCode='needs_person', resultJson=?, artifactIdsJson='[]', endedAt=? WHERE childChatId=? AND status='running'",
      )
      .run(JSON.stringify(envelope), now, childChatId).changes > 0
  );
}

export function stallHelper(
  db: DatabaseSync,
  now: number,
  childChatId: string,
  { why, trail }: { why: string; trail: readonly TrailStep[] },
): boolean {
  const envelope = {
    status: 'failed',
    reason: 'stalled',
    summary: `The helper stalled and Botroom stopped it: ${why}`,
    findings: [],
    limitations: ['It did not finish. Its trail shows each step it took and what came back.'],
    artifacts: [],
    proposals: [],
    nextAction:
      'Read its trail. Then start a new helper on a stronger model with the step that failed in the task, do that step yourself, or ask the person when only they can unblock it.',
  };
  return (
    db
      .prepare(
        "UPDATE helper_runs SET status='failed', errorCode='stalled', resultJson=?, trailJson=?, artifactIdsJson='[]', endedAt=? WHERE childChatId=? AND status='running'",
      )
      .run(JSON.stringify(envelope), JSON.stringify(trail), now, childChatId).changes > 0
  );
}

export function traceHelper(db: DatabaseSync, childChatId: string, trail: readonly TrailStep[]) {
  db.prepare("UPDATE helper_runs SET trailJson=? WHERE childChatId=? AND status='running'").run(
    JSON.stringify(trail),
    childChatId,
  );
}
