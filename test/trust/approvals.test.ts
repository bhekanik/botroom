import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { Execution } from '../../server/execution/execution.ts';
import { approvalPayload } from '../../workers/protocol/approvals.ts';
import { releaseBlockers } from '../../ops/release/idle-gate.mjs';
import type { TestContext } from 'node:test';
import { fake } from '../support/fake.ts';
import type { CoordinatorMessage, Job, WorkerMessage } from '../../server/execution/index.ts';

type Recording = EventEmitter & {
  messages: CoordinatorMessage[];
  readyState: number;
  send(json: string): void;
  close(): void;
};

const capabilities = [
  'workspace:scratch',
  'workspace:other',
  'engine:codex',
  'auth:codex',
  'approval:native',
  'file:write',
];
function fixture(t: TestContext, db = new DatabaseSync(':memory:')) {
  let now = 100_000;
  let execution = new Execution(db, { now: () => now, maxJobMs: 10_000 });
  t.after(() => {
    execution.close();
    db.close();
  });
  function connect(identity: { workerId: string }, caps = capabilities) {
    const socket = new EventEmitter() as Recording;
    socket.messages = [];
    socket.readyState = 1;
    socket.send = (json: string) => socket.messages.push(JSON.parse(json));
    socket.close = () => {
      socket.readyState = 3;
      socket.emit('close');
    };
    execution.attach(identity.workerId, socket);
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({ type: 'hello', version: 1, inventory: { capabilities: caps } }),
    );
    return socket;
  }
  function pair(grants = capabilities) {
    const { code } = execution.createEnrollment({ capabilities: grants, botIds: ['bot'] });
    const identity = execution.enroll({ code, name: 'Computer' });
    return { ...identity, socket: connect(identity) };
  }
  const worker = pair();
  const submit = (requestId = 'task-a', workspaceId = 'scratch') =>
    execution.submit(
      { kind: 'agent', engine: 'codex', prompt: 'Do authorized task', workspaceId },
      { chatId: requestId, botId: 'bot', requestId },
    );
  function request(
    job: Job,
    id = 'approval-a',
    details: { command: string; cwd?: string; reason?: string } = {
      command: 'echo permitted',
      cwd: '/scratch',
      reason: 'Exact command',
    },
  ) {
    const request = {
      engine: 'codex',
      kind: 'command',
      nativeRequestId: 'rpc-1',
      sessionId: 'thread-a',
      details,
    };
    const { fingerprint } = approvalPayload(request, {
      jobId: job.id,
      generation: job.generation,
      workspaceId: job.input.workspaceId,
      deadline: job.deadline,
      engine: 'codex',
    });
    const message = {
      type: 'approval_request',
      jobId: job.id,
      generation: job.generation,
      approvalId: id,
      fingerprint,
      request,
    };
    execution.receive(job.workerId!, fake<WorkerMessage>(message));
    return message;
  }
  return {
    get execution() {
      return execution;
    },
    db,
    worker,
    pair,
    submit,
    request,
    connect,
    advance: (ms: number) => {
      now += ms;
      execution.tick();
    },
    restart: () => {
      execution.close();
      execution = new Execution(db, { now: () => now, maxJobMs: 10_000 });
    },
  };
}

test('native approval is exact, durable, nonmodal and does not release its worker or reserved workspace', async (t) => {
  const f = fixture(t);
  const { execution, worker } = f;
  const job = f.submit();
  const message = f.request(job);
  assert.equal(execution.job(job.id)!.status, 'waiting_approval');
  f.db.exec(
    'CREATE TABLE runs (status TEXT NOT NULL); CREATE TABLE dream_jobs (status TEXT NOT NULL)',
  );
  assert.equal(
    releaseBlockers(f.db),
    1,
    'a native approval already occupies a worker and blocks release',
  );
  assert.equal((await execution.wait(job.id, 1000))!.status, 'waiting_approval');
  assert.equal(execution.workers()[0]!.activeJobs, 1);
  const second = f.pair();
  const conflicting = f.submit('conflicting', 'scratch');
  assert.equal(conflicting.status, 'waiting_resource');
  const independent = f.submit('independent', 'other');
  assert.equal(independent.status, 'running');
  assert.equal(independent.workerId, second.workerId);
  assert.throws(
    () =>
      execution.decideApproval({ id: message.approvalId, fingerprint: 'stale', decision: 'allow' }),
    /changed/,
  );
  assert.equal(worker.socket.messages.filter((m) => m.type === 'approval_decision').length, 0);
  const decision = { id: message.approvalId, fingerprint: message.fingerprint, decision: 'allow' };
  assert.equal(execution.decideApproval(decision).status, 'approved');
  assert.deepEqual(
    worker.socket.messages.find((m) => m.type === 'approval_decision'),
    {
      type: 'approval_decision',
      jobId: job.id,
      generation: job.generation,
      approvalId: message.approvalId,
      fingerprint: message.fingerprint,
      decision: 'allow',
    },
  );
  execution.decideApproval(decision);
  assert.throws(
    () => execution.decideApproval({ ...decision, decision: 'deny' }),
    /different decision/,
  );
  execution.receive(
    job.workerId!,
    fake<WorkerMessage>({
      type: 'approval_ack',
      jobId: job.id,
      generation: job.generation,
      approvalId: message.approvalId,
      fingerprint: message.fingerprint,
      decision: 'allow',
    }),
  );
  assert.equal(execution.job(job.id)!.status, 'running');
  assert.equal(
    execution.job(conflicting.id)!.status,
    'waiting_resource',
    'An acknowledged grant still reserves the workspace until task settles',
  );
  assert.equal(execution.decideApproval(decision).decision, 'allow');
  assert.equal(
    worker.socket.messages.filter((m) => m.type === 'approval_decision').length,
    1,
    'a replayed answer never sends a second grant',
  );
});

test('restart and socket loss retain pending cards and retry the same decision only on its original worker', (t) => {
  const f = fixture(t);
  const job = f.submit();
  const message = f.request(job);
  f.restart();
  const socket = f.connect(f.worker);
  assert.equal(f.execution.approval(message.approvalId)!.status, 'pending');
  f.execution.decideApproval({
    id: message.approvalId,
    fingerprint: message.fingerprint,
    decision: 'allow',
  });
  const first = socket.messages.find((m) => m.type === 'approval_decision');
  f.restart();
  const recovered = f.connect(f.worker);
  f.execution.tick();
  assert.deepEqual(
    recovered.messages.find((m) => m.type === 'approval_decision'),
    first,
  );
  assert.equal(
    recovered.messages.some((m) => m.type === 'execute'),
    false,
  );
});

test('a receipt cannot acknowledge an undecided request or claim success with an unanswered approval', (t) => {
  const f = fixture(t);
  const job = f.submit();
  const message = f.request(job);
  f.execution.receive(
    job.workerId!,
    fake<WorkerMessage>({
      type: 'approval_ack',
      jobId: job.id,
      generation: job.generation,
      approvalId: message.approvalId,
      fingerprint: message.fingerprint,
      decision: null,
    }),
  );
  assert.equal(f.execution.approval(message.approvalId)!.acknowledged, 0);
  f.execution.receive(
    job.workerId!,
    fake<WorkerMessage>({
      type: 'complete',
      jobId: job.id,
      generation: job.generation,
      status: 'completed',
      result: { exitCode: 0 },
    }),
  );
  assert.equal(f.execution.job(job.id)!.status, 'needs_review');
  assert.equal(f.execution.approval(message.approvalId)!.status, 'invalidated');
});

test('declared dependent work waits for real success, not approval, and cannot name another conversation’s work', (t) => {
  const f = fixture(t);
  const job = f.submit();
  const message = f.request(job);
  f.pair();
  const dependent = f.execution.submit(
    {
      kind: 'file',
      action: 'write',
      workspaceId: 'other',
      path: 'dependent.txt',
      data: 'eA==',
      dependsOn: [job.id],
    },
    { botId: 'bot', chatId: job.chatId, requestId: 'dependent' },
  );
  assert.equal(dependent.status, 'waiting_dependency');
  assert.equal(dependent.workerId, null);
  f.execution.decideApproval({
    id: message.approvalId,
    fingerprint: message.fingerprint,
    decision: 'allow',
  });
  assert.equal(f.execution.job(dependent.id)!.status, 'waiting_dependency');
  f.execution.receive(
    job.workerId!,
    fake<WorkerMessage>({
      type: 'complete',
      jobId: job.id,
      generation: job.generation,
      status: 'completed',
      result: { exitCode: 0 },
    }),
  );
  assert.equal(f.execution.job(dependent.id)!.status, 'running');
  assert.throws(
    () =>
      f.execution.submit(
        {
          kind: 'file',
          action: 'write',
          workspaceId: 'other',
          path: 'bad.txt',
          data: 'eA==',
          dependsOn: [job.id],
        },
        { botId: 'bot', chatId: 'another-chat', requestId: 'foreign-dependency' },
      ),
    /this bot conversation/,
  );
});

for (const action of ['expire', 'revoke', 'auth-lost'])
  test(`${action} invalidates approval; late/replayed decisions cannot dispatch`, (t) => {
    const f = fixture(t);
    const job = f.submit();
    const message = f.request(job);
    if (action === 'expire') f.advance(10_001);
    if (action === 'revoke') f.execution.revoke(job.workerId!);
    if (action === 'auth-lost')
      f.connect(
        f.worker,
        capabilities.filter((c) => c !== 'auth:codex'),
      );
    assert.throws(
      () =>
        f.execution.decideApproval({
          id: message.approvalId,
          fingerprint: message.fingerprint,
          decision: 'allow',
        }),
      /stale/,
    );
    f.execution.receive(job.workerId!, fake<WorkerMessage>(message));
    assert.equal(
      f.worker.socket.messages.some((m) => m.type === 'approval_decision'),
      false,
    );
    assert.notEqual(f.execution.approval(message.approvalId)!.status, 'pending');
  });

test('a worker cannot request owner permission without the separate owner approval grant', (t) => {
  const f = fixture(t);
  f.execution.revoke(f.worker.workerId);
  const ungranted = f.pair(capabilities.filter((c) => c !== 'approval:native'));
  const job = f.submit();
  assert.equal(job.workerId, ungranted.workerId);
  assert.equal(
    (
      ungranted.socket.messages.find((m) => m.type === 'execute') as Extract<
        CoordinatorMessage,
        { type: 'execute' }
      >
    ).job.approvals,
    undefined,
  );
  f.request(job);
  assert.equal(f.execution.job(job.id)!.status, 'cancelling');
  assert.equal(f.execution.approvals().length, 0);
});

test('approval review is never truncated, IDs and full payload cannot be revised on replay', (t) => {
  const f = fixture(t);
  const job = f.submit();
  const message = f.request(job);
  assert.throws(
    () => f.request(job, message.approvalId, { command: 'different command' }),
    /reused/,
  );
  assert.throws(() => f.request(job, 'oversized', { command: 'x'.repeat(17 * 1024) }), /16 KiB/);
  assert.equal(f.execution.approvals().length, 1);
  f.execution.receive(
    job.workerId!,
    fake<WorkerMessage>({ ...message, generation: job.generation + 1 }),
  );
  assert.equal(f.execution.approvals().length, 1);
  assert.throws(
    () =>
      f.execution.receive(
        job.workerId!,
        fake<WorkerMessage>({
          ...message,
          approvalId: 'changed-fingerprint',
          fingerprint: 'wrong',
        }),
      ),
    /fingerprint/,
  );
});

test('startup holds an unacknowledged allow that has no reviewed context, and neither an answer nor a recheck sends it', (t) => {
  const f = fixture(t);
  const job = f.submit();
  const message = f.request(job);
  f.execution.close();
  f.db.exec('ALTER TABLE execution_approvals DROP COLUMN checkError');
  f.db
    .prepare(
      "UPDATE execution_approvals SET status='approved',decision='allow',review=NULL,acknowledged=0 WHERE id=?",
    )
    .run(message.approvalId);
  f.restart();
  const socket = f.connect(f.worker);
  f.execution.tick();
  const approval = f.execution.approval(message.approvalId)!;
  assert.equal(approval.status, 'pending');
  assert.equal(approval.decision, null);
  assert.equal(approval.checkError, 'native_check_required');
  assert.equal(approval.released, 1, 'an old unacknowledged allow cannot prove nonexecution');
  assert.equal(
    socket.messages.filter((m) => m.type === 'approval_decision' && m.decision === 'allow').length,
    0,
  );
  assert.throws(
    () =>
      f.execution.decideApproval({
        id: approval.id,
        fingerprint: approval.fingerprint,
        decision: 'allow',
      }),
    /check/,
  );
  const checked = f.execution.recheckApproval({
    id: approval.id,
    fingerprint: approval.fingerprint,
    expectedRevision: approval.updated,
  });
  assert.equal(checked!.status, 'pending');
  assert.equal(checked!.checkError, null);
  assert.equal(
    socket.messages.filter((m) => m.type === 'approval_decision' && m.decision === 'allow').length,
    0,
  );
});
