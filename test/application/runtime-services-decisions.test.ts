import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createDecisionApplication } from '../../server/application/decisions.ts';
import { ApplicationReceipts } from '../../server/application/receipts.ts';
import { createStopRetries } from '../../server/application/stop-retry.ts';
import { createHttpApp } from '../../server/http/app.ts';
import type { DecisionDependencies } from '../../server/application/decisions.ts';

type Approval = NonNullable<ReturnType<DecisionDependencies['approval']>>;
type Run = NonNullable<ReturnType<DecisionDependencies['run']>>;

const principal = Object.freeze({
  account: 'alice',
  accountId: 'alice-id',
  context: 'alice-context',
});
const other = Object.freeze({ account: 'bob', accountId: 'bob-id', context: 'bob-context' });

const sole = { value: true };
function fixture({ settles = true }: { settles?: boolean } = {}) {
  const db = new DatabaseSync(':memory:');
  const receipts = new ApplicationReceipts(db);
  const approval: Approval = {
    id: 'approval-1',
    jobId: 'job-1',
    generation: 2,
    workerId: 'worker-1',
    fingerprint: 'fp-1',
    status: 'pending',
    decision: null,
    created: 1,
    updated: 5,
    payload: { command: 'ls' },
    review: null,
  };
  const run: Run = {
    id: 'run-1',
    chatId: 'chat-1',
    requestId: 'req-1',
    rootRunId: 'root-1',
    status: 'running',
    created: 7,
  };
  let current = run;
  let last: Parameters<DecisionDependencies['decide']>[0] | undefined;
  const calls = {
    decide: 0,
    stop: 0,
    failStops: 0,
    get last() {
      return last;
    },
  };
  const dependencies = {
    approval: (id: string) => (id === approval.id ? approval : null),
    decide: (input: Parameters<DecisionDependencies['decide']>[0]) => {
      calls.decide++;
      last = input;
      if (!settles) return approval;
      approval.status = input.decision === 'allow' ? 'approved' : 'denied';
      approval.decision = input.decision;
      approval.updated++;
      return approval;
    },
    run: (id: string) => (id === run.id ? run : null),
    currentRun: (chatId: string) => (chatId === run.chatId ? current : null),
    runAccount: (id: string) => (id === run.id ? 'alice' : 'bob'),
    approvalAccount: (workerId: string) => (workerId === approval.workerId ? 'alice' : 'bob'),
    stop: async () => {
      calls.stop++;
      run.status = 'cancelled';
      if (calls.failStops > 0) {
        calls.failStops--;
        throw new Error('The computer did not confirm the cancel.');
      }
    },
    soleAudience: () => sole.value,
  };
  const restart = () =>
    createDecisionApplication({ ...dependencies, receipts: new ApplicationReceipts(db) });
  const decision = createDecisionApplication({ ...dependencies, receipts });
  return {
    decision,
    restart,
    receipts,
    approval,
    run,
    calls,
    replaceRun: (next: Run) => {
      current = next;
    },
  };
}

const input = (overrides?: {
  fingerprint?: string;
  decision?: string;
  expectedRevision?: number;
}) => ({ operationId: randomUUID(), fingerprint: 'fp-1', decision: 'allow', ...overrides });

test('an approval decision is one durable effect: a retry returns its receipt, and neither a retry nor a later call can change it', async () => {
  const f = fixture(),
    body = input();
  const first = await f.decision.decideApproval(principal, 'approval-1', body);
  assert.deepEqual([first.operation, first.status], ['approval.decide', 'approved']);
  assert.equal((await f.decision.decideApproval(principal, 'approval-1', body)).status, 'approved');
  assert.equal(f.calls.decide, 1);
  assert.equal(f.decision.receipt(principal, body.operationId).status, 'approved');
  await assert.rejects(
    f.decision.decideApproval(principal, 'approval-1', { ...body, decision: 'deny' }),
    /different decision/,
  );
  assert.equal(
    (await f.decision.decideApproval(principal, 'approval-1', input())).status,
    'approved',
  );
  await assert.rejects(
    f.decision.decideApproval(principal, 'approval-1', input({ decision: 'deny' })),
    /different decision/,
  );
  assert.equal(f.calls.decide, 1);
  const unsettled = fixture({ settles: false });
  const unknown = await unsettled.decision.decideApproval(principal, 'approval-1', body);
  assert.equal(unknown.status, 'pending');
  const restarted = unsettled.restart();
  assert.deepEqual(await restarted.decideApproval(principal, 'approval-1', body), unknown);
  await assert.rejects(
    restarted.decideApproval(principal, 'approval-1', { ...body, decision: 'deny' }),
    { code: 'idempotency_conflict' },
  );
  assert.equal(unsettled.calls.decide, 1, 'a restart never sends an uncertain decision again');
});

test('a wrong fingerprint or stale revision is refused before any effect', async () => {
  const f = fixture();
  await assert.rejects(
    f.decision.decideApproval(principal, 'approval-1', input({ fingerprint: 'wrong' })),
    /Approval changed/,
  );
  await assert.rejects(
    f.decision.decideApproval(principal, 'approval-1', input({ expectedRevision: 4 })),
    /changed since/,
  );
  assert.equal(f.calls.decide, 0);
});

test('another account cannot read or decide the approval', async () => {
  const f = fixture();
  await assert.rejects(
    f.decision.decideApproval(other, 'approval-1', input()),
    /Approval not found/,
  );
  assert.throws(() => f.decision.approvalView(other, 'approval-1'), /Approval not found/);
  assert.equal(f.calls.decide, 0);
});

test('Stop requests cancellation once, on a running or a finished run, and a retry returns the same receipt', async () => {
  const f = fixture(),
    body = { operationId: randomUUID() };
  const first = await f.decision.stopRun(principal, 'run-1', body);
  assert.equal(first.status, 'cancellation_requested');
  assert.equal(first.runStatus, 'cancelled');
  assert.equal(
    (await f.decision.stopRun(principal, 'run-1', body)).status,
    'cancellation_requested',
  );
  assert.equal(f.calls.stop, 1);
  const done = fixture();
  done.run.status = 'completed';
  const receipt = await done.decision.stopRun(principal, 'run-1', body);
  assert.equal(receipt.status, 'already_terminal');
  assert.deepEqual(await done.decision.stopRun(principal, 'run-1', body), receipt);
  assert.equal(done.calls.stop, 1, 'a finished run still ends the work it left waiting, once');
});

test('a retried Stop that failed tries the remaining work again, and reports uncertainty while it still fails', async () => {
  const f = fixture(),
    body = { operationId: randomUUID() };
  f.calls.failStops = 2;
  await assert.rejects(f.decision.stopRun(principal, 'run-1', body), { code: 'unavailable' });
  const stored = f.receipts.find(principal.account, body.operationId)!;
  assert.equal(stored.status, 'unknown');
  assert.equal(
    JSON.parse(stored.result).status,
    'unknown',
    'a stored failure never claims success',
  );
  await assert.rejects(f.decision.stopRun(principal, 'run-1', body), {
    code: 'unavailable',
    outcome: 'unknown',
  });
  assert.equal(f.calls.stop, 2, 'the retry asked Stop again');
  assert.equal(f.receipts.find(principal.account, body.operationId)!.status, 'unknown');
  const resumed = await f.decision.stopRun(principal, 'run-1', body);
  assert.deepEqual([resumed.status, resumed.runStatus], ['cancellation_requested', 'cancelled']);
  assert.equal(f.receipts.find(principal.account, body.operationId)!.status, 'succeeded');
  assert.deepEqual(await f.decision.stopRun(principal, 'run-1', body), resumed);
  assert.equal(f.calls.stop, 3, 'a confirmed Stop is not asked again');
});

test('a retried Stop of a running turn in a shared chat finishes the work its first try left', async () => {
  const f = fixture(),
    body = { operationId: randomUUID() };
  sole.value = false;
  try {
    f.calls.failStops = 1;
    await assert.rejects(f.decision.stopRun(principal, 'run-1', body), { code: 'unavailable' });
    assert.equal(f.run.status, 'cancelled', 'the first try ended the run before it failed');
    const resumed = await f.restart().stopRun(principal, 'run-1', body);
    assert.equal(resumed.status, 'cancellation_requested');
    assert.equal(f.calls.stop, 2);
  } finally {
    sole.value = true;
  }
});

test('a retried Stop on a finished run ends the waiting work its first try left and stays already finished', async () => {
  const f = fixture(),
    body = { operationId: randomUUID() };
  f.run.status = 'completed';
  f.calls.failStops = 1;
  await assert.rejects(f.decision.stopRun(principal, 'run-1', body), { code: 'unavailable' });
  const resumed = await f.decision.stopRun(principal, 'run-1', body);
  assert.equal(resumed.status, 'already_terminal');
  assert.equal(f.calls.stop, 2);
});

test('Stop on a finished run in a shared chat leaves other people’s waiting work alone', async () => {
  const f = fixture();
  f.run.status = 'completed';
  sole.value = false;
  try {
    const receipt = await f.decision.stopRun(principal, 'run-1', { operationId: randomUUID() });
    assert.equal(receipt.status, 'already_terminal');
    assert.equal(f.calls.stop, 0);
  } finally {
    sole.value = true;
  }
});

test('Stop refuses a replaced run, a stale revision and another account', async () => {
  const f = fixture();
  f.replaceRun({ ...f.run, id: 'run-2' });
  await assert.rejects(
    f.decision.stopRun(principal, 'run-1', { operationId: randomUUID() }),
    /no longer current/,
  );
  f.replaceRun(f.run);
  f.run.created = 8;
  await assert.rejects(
    f.decision.stopRun(principal, 'run-1', { operationId: randomUUID(), expectedRevision: 7 }),
    /changed since/,
  );
  await assert.rejects(
    f.decision.stopRun(other, 'run-1', { operationId: randomUUID() }),
    /Run not found/,
  );
  assert.equal(f.calls.stop, 0);
});

test('a Stop receipt reads as pending while cancellation is in flight, then unknown if cleanup fails', async () => {
  const db = new DatabaseSync(':memory:');
  const receipts = new ApplicationReceipts(db);
  const run: Run = {
    id: 'run-1',
    chatId: 'chat-1',
    requestId: 'req-1',
    rootRunId: 'root-1',
    status: 'running',
    created: 7,
  };
  let releaseStop!: (err: Error) => void;
  const decision = createDecisionApplication({
    receipts,
    approval: () => null,
    decide: () => {
      throw new Error('unused');
    },
    run: (id) => (id === run.id ? run : null),
    currentRun: () => run,
    runAccount: () => 'alice',
    approvalAccount: () => 'alice',
    stop: async () => {
      run.status = 'cancelled';
      await new Promise<void>((_, reject) => {
        releaseStop = reject;
      });
    },
    soleAudience: () => true,
  });
  const operationId = randomUUID();
  const inFlight = decision.stopRun(principal, 'run-1', { operationId });
  await Promise.resolve();
  assert.equal(decision.receipt(principal, operationId).status, 'pending');
  releaseStop(new Error('computer cancel failed'));
  await assert.rejects(inFlight, { code: 'unavailable' });
  assert.equal(decision.receipt(principal, operationId).status, 'unknown');
});

test('a Stop retry reads as pending while running, ignores concurrent duplicates, and recovers after restart from pending', async () => {
  const db = new DatabaseSync(':memory:');
  const run: Run = {
    id: 'run-1',
    chatId: 'chat-1',
    requestId: 'req-1',
    rootRunId: 'root-1',
    status: 'running',
    created: 7,
  };
  let currentRun = run;
  let calls = 0;
  let release!: (err?: Error) => void;
  const make = () =>
    createDecisionApplication({
      receipts: new ApplicationReceipts(db),
      approval: () => null,
      decide: () => {
        throw new Error('unused');
      },
      run: (id) => (id === run.id ? run : null),
      currentRun: () => currentRun,
      runAccount: () => 'alice',
      approvalAccount: () => 'alice',
      stop: async () => {
        calls++;
        run.status = 'cancelled';
        await new Promise<void>((resolve, reject) => {
          release = (err) => (err ? reject(err) : resolve());
        });
      },
      soleAudience: () => true,
    });

  const firstApp = make();
  const operationId = randomUUID();
  const initial = firstApp.stopRun(principal, 'run-1', { operationId });
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(firstApp.receipt(principal, operationId).status, 'pending');
  assert.equal(
    createStopRetries(db, undefined, firstApp.isStopInFlight)('alice')('chat-1', 'run-1'),
    null,
  );
  release(new Error('first cleanup failed'));
  await assert.rejects(initial, { code: 'unavailable' });
  assert.equal(firstApp.receipt(principal, operationId).status, 'unknown');

  const retry = firstApp.stopRun(principal, 'run-1', { operationId });
  await Promise.resolve();
  assert.equal(calls, 2);
  assert.equal(firstApp.receipt(principal, operationId).status, 'pending');
  currentRun = { ...run, id: 'run-2', requestId: 'req-2', rootRunId: 'root-2', status: 'running' };
  const duplicate = await firstApp.stopRun(principal, 'run-1', { operationId });
  assert.equal(duplicate.status, 'pending');
  assert.equal(
    calls,
    2,
    'concurrent duplicate retry returns pending even after a newer run starts',
  );
  currentRun = run;
  release();
  assert.equal((await retry).status, 'cancellation_requested');

  const pendingOpId = randomUUID();
  const beforeCrash = make();
  run.status = 'running';
  const crashed = beforeCrash.stopRun(principal, 'run-1', { operationId: pendingOpId });
  await Promise.resolve();
  assert.equal(beforeCrash.receipt(principal, pendingOpId).status, 'pending');

  const restarted = make();
  assert.equal(restarted.receipt(principal, pendingOpId).status, 'unknown');
  assert.deepEqual(
    createStopRetries(db, undefined, restarted.isStopInFlight)('alice')('chat-1', 'run-1'),
    { runId: 'run-1', operationId: pendingOpId },
  );
  const resumed = restarted.stopRun(principal, 'run-1', { operationId: pendingOpId });
  await Promise.resolve();
  assert.equal(restarted.receipt(principal, pendingOpId).status, 'pending');
  release();
  assert.equal((await resumed).status, 'cancellation_requested');
  void crashed.catch(() => {});
});

test('a fresh Stop on a cancelled run refuses when newer work superseded it, and concurrent or failed retries stay serialized and retryable', async () => {
  const db = new DatabaseSync(':memory:');
  let clock = 200;
  const receipts = new ApplicationReceipts(db, { now: () => clock });
  const run: Run = {
    id: 'run-1',
    chatId: 'chat-1',
    requestId: 'req-1',
    rootRunId: 'root-1',
    status: 'running',
    created: 100,
  };
  let release!: (err?: Error) => void;
  let calls = 0;
  let superseded = false;
  const supersededSince: number[] = [];
  const app = createDecisionApplication({
    receipts,
    approval: () => null,
    decide: () => {
      throw new Error('unused');
    },
    run: (id) => (id === run.id ? run : null),
    currentRun: () => run,
    runAccount: () => 'alice',
    approvalAccount: () => 'alice',
    stopWorkSuperseded: (_chatId, _runId, started) => {
      supersededSince.push(started);
      return superseded;
    },
    soleAudience: () => false,
    stop: async () => {
      calls++;
      run.status = 'cancelled';
      await new Promise<void>((resolve, reject) => {
        release = (err) => (err ? reject(err) : resolve());
      });
    },
  });

  const op1 = randomUUID();
  const op2 = randomUUID();
  const first = app.stopRun(principal, 'run-1', { operationId: op1 });
  await Promise.resolve();
  assert.equal(calls, 1);

  const concurrentOtherOp = await app.stopRun(principal, 'run-1', { operationId: op2 });
  assert.equal(concurrentOtherOp.status, 'pending');
  assert.equal(app.receipt(principal, op2).status, 'pending');
  assert.equal(
    createStopRetries(db, undefined, app.isStopInFlight)('alice')('chat-1', 'run-1'),
    null,
  );

  release(new Error('provider pause failed'));
  await assert.rejects(first, { code: 'unavailable' });

  superseded = true;
  await assert.rejects(app.stopRun(principal, 'run-1', { operationId: randomUUID() }), {
    code: 'idempotency_conflict',
  });
  assert.equal(calls, 1);

  superseded = false;
  clock = 300;
  const op3 = randomUUID();
  const retryWithNewId = app.stopRun(principal, 'run-1', { operationId: op3 });
  await Promise.resolve();
  assert.equal(calls, 2);

  const replayOp1WhileOp3InFlight = await app.stopRun(principal, 'run-1', { operationId: op1 });
  assert.equal(replayOp1WhileOp3InFlight.status, 'pending');
  assert.equal(app.receipt(principal, op1).status, 'pending');
  assert.equal(calls, 2);

  release(new Error('provider pause failed again'));
  await assert.rejects(retryWithNewId, { code: 'unavailable' });
  assert.equal(receipts.find('alice', op3)?.status, 'unknown');

  clock = 400;
  const replayOp3 = app.stopRun(principal, 'run-1', { operationId: op3 });
  await Promise.resolve();
  assert.equal(calls, 3);
  const op4 = randomUUID();
  const joinedDuringRetry = await app.stopRun(principal, 'run-1', { operationId: op4 });
  assert.equal(joinedDuringRetry.status, 'pending');
  assert.equal(app.receipt(principal, op4).status, 'pending');
  release();
  assert.equal((await replayOp3).status, 'already_terminal');
  assert.equal(receipts.find('alice', op1)?.status, 'succeeded');
  assert.equal(receipts.find('alice', op2)?.status, 'succeeded');
  assert.equal(receipts.find('alice', op3)?.status, 'succeeded');
  assert.equal(receipts.find('alice', op4)?.status, 'succeeded');

  clock = 500;
  supersededSince.length = 0;
  const afterSuccess = await app.stopRun(principal, 'run-1', { operationId: randomUUID() });
  assert.equal(afterSuccess.status, 'already_terminal');
  assert.equal(calls, 3);
  assert.deepEqual(supersededSince, [200]);

  superseded = true;
  await assert.rejects(app.stopRun(principal, 'run-1', { operationId: randomUUID() }), {
    code: 'idempotency_conflict',
  });
});
