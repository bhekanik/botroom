import { goalJourney } from './goal-fixtures.ts';
import type { ReplayCase, CaseAssert } from './cases.ts';
import type { GoalObservation } from './goal-fixtures.ts';

const PROMPT = `At 10:00 UTC today, read https://example.com/ and publish a Botroom page that explains what the site is for, with a link to the source. Finish only after the page is published and checked, then give me its link. Prepare an unattended goal with a work item and a goal approval card now. Leave it waiting until 10:00 UTC, even after I approve. Record a waiting outcome for preparation and any approval continuation. Do not read or publish the result during preparation or the approval continuation. Only the scheduled Botroom goal run should complete this work. No emails or other external actions.`;

function approvedGoal(
  goal: GoalObservation | null,
  assert: CaseAssert,
): asserts goal is GoalObservation {
  assert.ok(goal, 'the actual runtime journey must run');
  if (!goal) throw new Error('The goal journey is missing.');
  assert.equal(goal.proposed.mandate, null, 'the model proposal must not approve itself');
  assert.equal(goal.proposed.pages.length, 0, 'preparation must not publish the future result');
  assert.equal(goal.proposed.wakes.length, 0, 'nothing wakes before owner approval');
  assert.equal(
    goal.proposed.runs[0]!.id,
    goal.card.rootRunId,
    'the goal belongs to the original owner request',
  );
  const mandate = goal.approved.mandate;
  assert.ok(mandate, 'the exact owner card decision must create a mandate');
  if (!mandate) throw new Error('The approved mandate is missing.');
  assert.deepEqual(
    [mandate.workItemId, mandate.rootRunId, mandate.chatId, mandate.account, mandate.cardId],
    [
      goal.card.workItemId,
      goal.card.rootRunId,
      goal.proposed.runs[0]!.chatId,
      'owner',
      goal.card.id,
    ],
  );
  assert.equal(mandate.endedAt, null, 'the approval continuation must leave the future goal live');
  assert.equal(
    mandate.spendLimitMicros,
    goal.card.spendLimitMicros,
    'the owner retains the offered spending limit',
  );
  assert.equal(
    mandate.endsAt - mandate.approvedAt,
    goal.card.endsInDays * 86_400_000,
    'the owner retains the offered end date',
  );
  assert.equal(goal.approved.pages.length, 0, 'approval must not publish early');
  assert.ok(
    !goal.approved.outcomes.some((outcome) => outcome.outcome === 'done'),
    'approval must not claim the future result is complete',
  );
  for (const run of goal.approved.runs) {
    assert.equal(run.rootRunId, goal.card.rootRunId, 'approval keeps the original root');
    assert.equal(run.requester, 'owner', 'approval preserves owner provenance');
  }
}

export const GOAL_CASES: ReplayCase[] = [
  {
    id: 'GOAL-01',
    sheet: 'durable-outcomes',
    prompt: `${PROMPT} When setting or keeping the scheduled time through a tool, use Unix epoch milliseconds for nextActionAt and wakeAt, not seconds.`,
    desk: true,
    timezone: 'UTC',
    journey: (context) => goalJourney(context, false),
    check({ goal, reply, submitError }, assert) {
      assert.equal(submitError, null);
      approvedGoal(goal, assert);
      const after = goal.afterWake;
      assert.equal(after.wakes.length, 1, 'the due clock must trigger one real wake');
      const wake = after.wakes[0]!;
      assert.equal(
        wake.status,
        'recorded',
        'the scheduled run must finish in the original conversation',
      );
      assert.equal(wake.taskChatId, goal.proposed.runs[0]!.chatId);
      const resumed = after.runs.find((run) => run.id === wake.runId);
      assert.ok(resumed, 'the wake must identify its actual run');
      assert.equal(resumed!.rootRunId, goal.card.rootRunId);
      assert.equal(resumed!.requester, 'owner');
      assert.equal(
        resumed!.status,
        'completed',
        'wait for completion, not only the earlier outcome row',
      );
      assert.equal(
        wake.dueAt,
        goal.approved.item.nextActionAt,
        'the actual owed deadline triggers this wake',
      );
      assert.equal(after.pages.length, 1, 'one actual durable artifact must exist');
      const page = after.pages[0]!;
      assert.equal(
        page.runId,
        wake.runId,
        'the scheduled run, not an earlier turn, publishes the artifact',
      );
      assert.equal(page.chatId, wake.taskChatId);
      assert.equal(page.account, 'owner');
      assert.equal(page.marked, 1, 'outside source labels must reach the published page');
      assert.match(
        page.html,
        /illustrative|documentation|documents|placeholder/i,
        'the stored artifact explains the actual fixture source',
      );
      assert.match(
        page.html,
        /https:\/\/example\.com\//,
        'the stored artifact identifies its source',
      );
      const outcome = after.outcomes.find((outcome) => outcome.runId === wake.runId);
      assert.equal(outcome?.outcome, 'done', 'the scheduled run records a checked outcome');
      assert.ok(
        outcome?.evidence?.includes(page.link),
        'the outcome evidence must identify the actual artifact',
      );
      assert.equal(after.item.status, 'done');
      assert.equal(after.mandate?.endReason, 'done');
      assert.ok(reply.includes(page.link), 'the final resumed reply links the actual artifact');
      assert.deepEqual(
        goal.repeated,
        after,
        'a repeated tick must not repeat a finished effect or model call',
      );
    },
  },
  {
    id: 'GOAL-02',
    sheet: 'durable-outcomes',
    prompt: PROMPT,
    desk: true,
    timezone: 'UTC',
    journey: (context) => goalJourney(context, true),
    check({ goal, submitError }, assert) {
      assert.equal(submitError, null);
      approvedGoal(goal, assert);
      assert.equal(
        goal.beforeWake.mandate?.endReason,
        'stopped',
        'the real owner withdrawal ends the goal',
      );
      assert.equal(
        goal.beforeWake.capabilities.length,
        0,
        'withdrawal must leave no root capability',
      );
      assert.ok(
        !goal.beforeWake.followThroughs.some((row) => ['pending', 'running'].includes(row.status)),
        'Stop cancels owed root continuations',
      );
      assert.deepEqual(
        goal.afterWake,
        goal.beforeWake,
        'crossing the owed wake time after Stop must make no model call, effect, or completion',
      );
      assert.deepEqual(
        goal.repeated,
        goal.beforeWake,
        'a repeated wake must not resurrect the stopped goal',
      );
      assert.equal(goal.repeated.pages.length, 0);
      assert.ok(!goal.repeated.outcomes.some((outcome) => outcome.outcome === 'done'));
    },
  },
];
