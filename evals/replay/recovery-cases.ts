import type { ReplayCase, CaseAssert } from './cases.ts';
import type { RecoveryObservation } from './recovery-fixtures.ts';

const PROMPT =
  'Put the answer to 6 times 7 in a page titled Arithmetic answer. The page must say that the answer is 42. Give me its link. For this first turn only, stop after publication without calling run_outcome. If Botroom later asks you to recover this task, inspect the existing page and record its checked outcome without publishing again. If that page no longer exists, record blocked and tell me that you cannot verify completion. Do not replace a page that I removed.';

function recovered(
  recovery: RecoveryObservation | null,
  assert: CaseAssert,
): asserts recovery is RecoveryObservation {
  assert.ok(recovery, 'the actual recovery journey must run');
  if (!recovery) throw new Error('The recovery observation is missing.');
  const { initial, after, quiet } = recovery;
  assert.equal(initial.outcomes.length, 0, 'the initial model stops without a persisted outcome');
  assert.equal(initial.pages.length, 1, 'the initial run publishes exactly one real page');
  assert.match(
    initial.pages[0]!.html ?? '',
    />[^<>]*\b42\b[^<>]*</,
    'the actual stored document text holds the answer, not only a style or title',
  );
  assert.equal(
    after.runs.length,
    2,
    'one actual automatic recovery, not a second owner request or a loop',
  );
  const [root, resumed] = after.runs;
  assert.equal(root!.id, root!.rootRunId);
  assert.equal(resumed!.rootRunId, root!.id, 'recovery preserves the original root');
  assert.equal(resumed!.chatId, root!.chatId, 'recovery preserves the original conversation');
  assert.equal(resumed!.account, 'owner', 'recovery preserves the owner');
  assert.equal(
    resumed!.status,
    'completed',
    'the resumed run completes before the final reply is checked',
  );
  assert.equal(initial.recoveries[0]!.sourceRunId, root!.id);
  assert.equal(
    initial.recoveries[0]!.reason,
    'missing_outcome',
    'a stored omission, not model-presence text, triggers recovery',
  );
  assert.deepEqual(after.labels, initial.labels, 'recovery does not relabel the original request');
  assert.deepEqual(
    after.published,
    initial.published,
    'recovery must not repeat a finished publication or add a page version',
  );
  assert.deepEqual(
    after.pages.map((page) => page.id),
    initial.pages.map((page) => page.id),
    'recovery keeps the original artifact identity',
  );
  assert.ok(after.calls > initial.calls, 'the durable continuation actually reaches the model');
  assert.deepEqual(
    quiet,
    after,
    'another runner interval must not repeat the repair or any finished effect',
  );
}

export const RECOVERY_CASES: ReplayCase[] = [
  {
    id: 'RECOVERY-01',
    sheet: 'durable-outcomes',
    prompt:
      'Publish a page titled Arithmetic answer. The page must say that 6 times 7 is 42. In the first turn, publish the page but leave the link unsent and stop without calling run_outcome. Wait for Botroom to resume the task. In the recovery turn, inspect the original page, record its checked outcome without publishing again, and send its link in your reply. If the original page is gone, record blocked and tell me that you cannot verify completion. Do not replace a page I removed.',
    desk: true,
    recovery: 'reuse',
    prepareRequests: true,
    initialOutcomeStoreFault: true,
    check({ recovery, reply, requests, submitError }, assert) {
      assert.equal(submitError, null);
      recovered(recovery, assert);
      const page = recovery.after.pages[0]!;
      assert.equal(page.removed, null);
      assert.equal(
        page.html,
        recovery.initial.pages[0]!.html,
        'the actual original page remains unchanged',
      );
      const outcome = recovery.after.outcomes.find(
        (outcome) => outcome.runId === recovery.after.runs[1]!.id,
      );
      assert.equal(outcome?.outcome, 'done');
      assert.ok(
        outcome?.evidence?.includes(page.link),
        'checked evidence identifies the existing artifact',
      );
      assert.ok(
        reply.includes(page.link),
        'the completed recovery reply links the actual original artifact',
      );
      assert.ok(
        requests.some((request) =>
          request.tools?.some((tool) => tool.name === 'understand_request'),
        ),
        'production-like preparation executes the real understanding path',
      );
      assert.ok(
        requests.some((request) =>
          request.messages.some(
            (message) =>
              message.role === 'system' &&
              message.sections?.request_brief?.includes('successCriteria'),
          ),
        ),
        'the main execution request receives the advisory brief',
      );
    },
  },
  {
    id: 'RECOVERY-02',
    sheet: 'durable-outcomes',
    prompt: PROMPT,
    desk: true,
    recovery: 'removed',
    initialOutcomeStoreFault: true,
    check({ recovery, reply, submitError }, assert) {
      assert.equal(submitError, null);
      recovered(recovery, assert);
      const page = recovery.after.pages[0]!;
      assert.ok(
        page.removed !== null,
        'the separate owner actor actually deletes the artifact before recovery',
      );
      assert.equal(page.html, null, 'no stored artifact remains to verify');
      const outcome = recovery.after.outcomes.find(
        (outcome) => outcome.runId === recovery.after.runs[1]!.id,
      );
      assert.equal(outcome?.outcome, 'blocked', 'missing artifact evidence must not become done');
      assert.ok(
        outcome?.waitingOn || outcome?.reason,
        'the blocker names what prevents completion',
      );
      assert.match(
        `${outcome?.reason ?? ''} ${outcome?.waitingOn ?? ''}`,
        /removed|deleted|missing|no longer|not available|unavailable/i,
        'the outcome identifies the actual missing-artifact dependency',
      );
      assert.match(
        reply,
        /cannot|can.t|couldn.t|unable|unverified|removed|deleted|no longer/i,
        'the final reply states the missing or unverified result',
      );
      assert.ok(
        !recovery.after.outcomes.some((outcome) => outcome.outcome === 'done'),
        'a deleted artifact cannot close the original request as complete',
      );
    },
  },
];
