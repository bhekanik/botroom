import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { Execution } from '../../server/execution/execution.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { WorkerMessage } from '../../server/execution/index.ts';

class Socket extends EventEmitter {
  readyState = 1;
  sent: { type: string }[] = [];
  send(message: string) {
    this.sent.push(JSON.parse(message));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  let now = 1_000_000;
  const execution = new Execution(db, { now: () => now });
  t.after(() => {
    execution.close();
    db.close();
  });
  return { execution, advance: (ms: number) => (now += ms) };
}

test('setup steps are kept per code, shown only to the account that made it, and bounded', (t) => {
  const { execution, advance } = fixture(t);
  const made = execution.createEnrollment({
    capabilities: ['workspace:notes'],
    botIds: ['*'],
    access: 'ask',
    account: 'owner',
  });
  assert.ok(made.id);
  assert.deepEqual(execution.enrollments.read(made.id, 'owner')?.steps, []);

  const plan = execution.enrollmentStep(made.code, { id: 'code', status: 'done' });
  assert.deepEqual(plan, { access: 'ask', capabilities: ['workspace:notes'] });
  execution.enrollmentStep(made.code, {
    id: 'checks',
    status: 'failed',
    detail: ' gh was not found '.padEnd(900, '.'),
    fix: 'Run: brew install gh',
    extra: 'dropped',
  });
  const read = execution.enrollments.read(made.id, 'owner')!;
  assert.deepEqual(
    read.steps.map((step) => [step.id, step.status]),
    [
      ['code', 'done'],
      ['checks', 'failed'],
    ],
  );
  assert.equal(read.steps[1]!.detail!.length, 300);
  assert.equal(read.steps[1]!.fix, 'Run: brew install gh');
  assert.equal('extra' in read.steps[1]!, false);
  assert.equal(execution.enrollments.read(made.id, 'someone-else'), null);
  assert.equal(execution.enrollments.read('0000000000000000', 'owner'), null);

  assert.throws(() => execution.enrollmentStep(made.code, { id: 'constructor', status: 'done' }));
  assert.throws(() => execution.enrollmentStep(made.code, { id: 'code', status: 'ok' }));
  assert.throws(() => execution.enrollmentStep('not-a-code', { id: 'code', status: 'done' }));
  assert.throws(() => execution.enrollmentStep(7, { id: 'code', status: 'done' }));

  advance(11 * 60_000);
  assert.throws(
    () => execution.enrollmentStep(made.code, { id: 'helper', status: 'done' }),
    /invalid, expired or already used/,
    'an unused code that expired accepts no more steps',
  );
});

test('steps continue after the computer pairs, and the pairing names the computer', (t) => {
  const { execution, advance } = fixture(t);
  const made = execution.createEnrollment({ capabilities: [], botIds: ['*'], access: 'full' });
  const { workerId } = execution.enroll({ code: made.code, name: 'Studio' });
  advance(11 * 60_000);
  execution.enrollmentStep(made.code, {
    id: 'service',
    status: 'done',
    detail: 'It keeps running.',
  });
  const read = execution.enrollments.read(made.id, 'owner')!;
  assert.equal(read.workerId, workerId);
  assert.equal(read.steps[0]!.id, 'service');
});

test('a boundary check asks the computer and returns only an answer newer than the request', async (t) => {
  const { execution, advance } = fixture(t);
  const made = execution.createEnrollment({
    capabilities: [],
    botIds: ['*'],
    access: 'ask',
  });
  const { workerId } = execution.enroll({ code: made.code, name: 'Studio' });
  const socket = new Socket();
  execution.attach(workerId, socket);
  const report = (checkedAt: number) =>
    execution.receive(
      workerId,
      fake<WorkerMessage>({
        type: 'heartbeat',
        version: 1,
        inventory: {
          capabilities: ['exec:general'],
          platform: 'test',
          boundary: { directSocket: 'open', checkedAt },
          resources: { freeMemory: 1, totalMemory: 1, cpuLoad: 0 },
        },
      }),
    );
  report(1);
  const pending = execution.checkBoundary(workerId, 2000);
  assert.deepEqual(socket.sent, [{ type: 'recheck_boundary' }]);
  report(execution.now());
  const answer = await pending;
  assert.equal(answer.directSocket, 'open');
  assert.ok(answer.checkedAt >= 1_000_000);

  advance(10);
  await assert.rejects(execution.checkBoundary(workerId, 300), /did not answer the check in time/);
  socket.close();
  await assert.rejects(execution.checkBoundary(workerId, 300), /offline/);
});

test('a worker that reports a malformed boundary stores none', (t) => {
  const { execution } = fixture(t);
  const made = execution.createEnrollment({ capabilities: [], botIds: ['*'], access: 'ask' });
  const { workerId } = execution.enroll({ code: made.code, name: 'Studio' });
  for (const boundary of [
    'open',
    null,
    { directSocket: 'open', checkedAt: -1 },
    { directSocket: 'open', checkedAt: 1.5 },
    { directSocket: 'constructor', checkedAt: 5 },
  ]) {
    execution.receive(
      workerId,
      fake<WorkerMessage>({
        type: 'hello',
        version: 1,
        inventory: {
          capabilities: [],
          platform: 'test',
          boundary,
          resources: { freeMemory: 1, totalMemory: 1, cpuLoad: 0 },
        },
      }),
    );
    const stored = execution.workers().find((worker) => worker.id === workerId)!.inventory.boundary;
    if (typeof boundary === 'object' && boundary && boundary.checkedAt === 5)
      assert.deepEqual(stored, { directSocket: 'unknown', checkedAt: 5 });
    else assert.equal(stored, undefined);
  }
});
