import assert from 'node:assert/strict';
import test from 'node:test';
import { createRunSlices } from '../../server/conversation/turn/run-slices.ts';
import type {
  RunTrackingDeps,
  ScheduledTask,
} from '../../server/conversation/turn/run-tracking-deps.ts';

function makeSlicesHarness(options: {
  scheduled: boolean;
  eligible: boolean;
  sliceCount: number;
  submit?: (...args: Parameters<RunTrackingDeps['submit']>) => Promise<void>;
}) {
  const deps = {
    store: {
      thread: () => ({ kind: 'task' }),
      sliceNumber: () => options.sliceCount,
      sliceToolCalls: () => 1,
      slicesOf: () => [
        ...Array.from({ length: options.sliceCount }, (_, i) => ({
          id: i === 0 ? 'root-1' : `r${i}`,
          rootRunId: 'root-1',
          chatId: 'task-1',
          created: Date.now() - 600_000,
        })),
        ...Array.from({ length: 4 }, (_, i) => ({
          id: `child-${i}`,
          chatId: `child-chat-${i}`,
          created: Date.now(),
        })),
      ],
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
    submit: options.submit ?? (async () => {}),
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
  return { ...createRunSlices(deps), deps };
}

test('continuesAtSliceEnd allows four scheduled slices even with four delegated child runs', () => {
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

for (const scheduled of [true, false])
  test(`${scheduled ? 'scheduled' : 'call summary'} continuation gets a new deadline after the previous slice expires`, async () => {
    const now = Date.now();
    const seen: number[] = [];
    const h = makeSlicesHarness({
      scheduled,
      eligible: true,
      sliceCount: 3,
      submit: async (_chat, _content, requestId, parent, options) => {
        assert.equal(requestId, 'slice-root-1-3');
        assert.equal(options?.endedSlice, 'r2');
        seen.push(parent!.deadline!);
      },
    });
    h.deps.endedSlices.set('r2', 'deadline');
    await h.startNextSlice(
      'task-1',
      {
        id: 'r2',
        chatId: 'task-1',
        rootRunId: 'root-1',
        requestId: scheduled ? 'schedule-1' : 'call_summary_1',
        created: now - 600000,
        deadline: now - 1,
        status: 'completed',
      },
      0,
    );
    assert.equal(seen.length, 1);
    assert.ok(seen[0]! >= now + 600000 && seen[0]! <= Date.now() + 600000);
  });
