import assert from 'node:assert/strict';
import test from 'node:test';
import { createRunSlices } from '../../server/conversation/turn/run-slices.ts';
import type {
  RunTrackingDeps,
  ScheduledTask,
} from '../../server/conversation/turn/run-tracking-deps.ts';

function makeSlicesHarness(options: { scheduled: boolean; eligible: boolean; sliceCount: number }) {
  const deps = {
    store: {
      thread: () => ({ kind: 'task' }),
      slicesOf: () => Array.from({ length: options.sliceCount }, (_, i) => ({ id: `r${i}` })),
      db: { prepare: () => ({ get: () => null }) },
    },
    endedSlices: new Map(),
    followThroughScopes: new Map(),
    timers: new Map(),
    stopEpochs: new Map(),
    requesters: { root: () => 'owner' },
    privacy: { isGroupChat: () => false, canSendIn: () => true },
    record: { deskOf: () => null, result: () => {} },
    recording: (_chatId: string, fn: () => unknown) => fn(),
    privateOwner: () => 'owner',
    contextScope: () => 'private',
    workItems: {
      outcomeFor: () => null,
      forRuns: () => [],
      resume: () => null,
      nudgeTarget: () => null,
    },
    originOf: () => 'internal',
    scheduleRuns: {
      forTask: () =>
        options.scheduled
          ? ({
              requestId: 'schedule-1',
              scheduleState: 'running',
              account: 'owner',
            } as ScheduledTask)
          : null,
    },
    scheduleEligible: () => options.eligible,
    submit: async () => {},
    isBusy: async () => false,
    policy: { cards: () => [] },
    execution: { approvals: () => [] },
    interactions: { questionTexts: () => [] },
    followThroughs: {
      close: () => {},
      recordSlice: () => false,
      sliceCause: () => undefined,
      completionExpected: () => false,
      record: () => {},
      snapshot: () => undefined,
      settleObserved: () => {},
      repairedBefore: () => false,
    },
    helpers: { settle: () => {}, waitingFor: () => false, ended: () => true },
    modelFallback: { attempts: () => [] },
    conversation: async () => ({ abort: async () => {} }),
    stopTree: async () => {},
    publicResearch: { get: () => null },
    ownWords: () => false,
    continuations: { open: () => false },
  } as unknown as RunTrackingDeps<ScheduledTask>;
  return createRunSlices(deps);
}

test('continuesAtSliceEnd allows eligible scheduled task runs up to 4 slices', () => {
  const chat = { id: 'task-1', parentId: 'desk-1' };
  const run = { rootRunId: 'root-1' };
  assert.equal(
    makeSlicesHarness({ scheduled: true, eligible: true, sliceCount: 1 }).continuesAtSliceEnd(
      chat,
      run,
    ),
    true,
  );
  assert.equal(
    makeSlicesHarness({ scheduled: true, eligible: true, sliceCount: 3 }).continuesAtSliceEnd(
      chat,
      run,
    ),
    true,
  );
  assert.equal(
    makeSlicesHarness({ scheduled: true, eligible: true, sliceCount: 4 }).continuesAtSliceEnd(
      chat,
      run,
    ),
    false,
  );
  assert.equal(
    makeSlicesHarness({ scheduled: true, eligible: false, sliceCount: 1 }).continuesAtSliceEnd(
      chat,
      run,
    ),
    false,
  );
  assert.equal(
    makeSlicesHarness({ scheduled: false, eligible: true, sliceCount: 1 }).continuesAtSliceEnd(
      chat,
      run,
    ),
    false,
  );
});
