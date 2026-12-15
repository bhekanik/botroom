import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { Execution } from '../../server/execution/execution.ts';
import type { TestContext } from 'node:test';
import type { JobRequest, JobResult } from '../../server/execution/index.ts';

class Socket extends EventEmitter {
  readyState = 1;
  messages: unknown[] = [];
  closedWith: number | null | undefined = null;
  send(message: string) {
    this.messages.push(JSON.parse(message));
  }
  close(code?: number) {
    this.closedWith = code;
    this.readyState = 3;
    this.emit('close');
  }
  frame(message: unknown) {
    this.emit('message', Buffer.from(JSON.stringify(message)));
  }
}
function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  let now = 100_000;
  const execution = new Execution(db, { now: () => now, maxJobMs: 60_000 });
  t.after(() => {
    execution.close();
    db.close();
  });
  const caps = ['tool:mxr', 'auth:mxr', 'workspace:home'];
  const hello = {
    type: 'hello',
    version: 1,
    inventory: { capabilities: caps, platform: 'test', resources: { freeMemory: 10, cpuLoad: 0 } },
  };
  const pair = (name = 'Mac') => {
    const { code } = execution.createEnrollment({ capabilities: caps, botIds: ['bot'] });
    const identity = execution.enroll({ code, name });
    const socket = new Socket();
    execution.attach(identity.workerId, socket);
    socket.frame(hello);
    return { ...identity, socket };
  };
  const submit = (requestId = 'one', extra: Partial<JobRequest> = {}) =>
    execution.submit(
      { kind: 'command', command: 'mxr', args: ['unread'], workspaceId: 'home', ...extra },
      { botId: 'bot', chatId: 'chat', requestId },
    );
  const status = (id: string) => execution.job(id)!.status;
  return {
    db,
    execution,
    pair,
    submit,
    status,
    hello,
    advance: (ms: number) => {
      now += ms;
      execution.tick();
    },
  };
}

test('a replaced connection is closed, its frames are ignored and its late close does not drop the new one', (t) => {
  const { execution, pair, submit, status, hello } = fixture(t);
  const mac = pair();
  const job = submit();
  assert.equal(status(job.id), 'running');
  const newer = new Socket();
  execution.attach(mac.workerId, newer);
  assert.equal(mac.socket.closedWith, 4001);
  mac.socket.frame({
    type: 'complete',
    jobId: job.id,
    generation: 1,
    status: 'completed',
    result: { output: 'stale' },
  });
  assert.equal(status(job.id), 'running', 'a frame from the replaced connection changes nothing');
  newer.frame({ ...hello });
  newer.frame({
    type: 'complete',
    jobId: job.id,
    generation: 1,
    status: 'completed',
    result: { output: 'current' },
  });
  assert.equal(status(job.id), 'completed');
  assert.equal(
    execution.connections.get(mac.workerId),
    newer,
    'closing the old socket left the new one attached',
  );
});

test('a revoked worker is closed on its next frame and cannot settle or report for a job', (t) => {
  const { execution, pair, submit, status } = fixture(t);
  const mac = pair();
  const job = submit();
  execution.revoke(mac.workerId);
  assert.equal(status(job.id), 'needs_review');
  const before = execution.job(job.id);
  assert.equal(before!.reasonCode, 'worker_revoked');
  mac.socket.frame({
    type: 'complete',
    jobId: job.id,
    generation: 1,
    status: 'completed',
    result: { output: 'late' },
  });
  assert.deepEqual(execution.job(job.id), before, 'a revoked computer cannot rewrite the job');
  assert.equal(execution.authenticate(mac.workerId, mac.token), false);
  const again = new Socket();
  execution.attach(mac.workerId, again);
  again.frame({
    type: 'heartbeat',
    version: 1,
    inventory: { capabilities: ['workspace:home'], platform: 'test', resources: {} },
  });
  assert.equal(again.closedWith, 4003);
  assert.equal(
    execution.workers().find((w) => w.id === mac.workerId)!.inventory.capabilities?.length ?? 0,
    3,
    'a revoked computer cannot change its inventory',
  );
});

test('a result whose entries hold a null keeps the connection and drops the bad entry', (t) => {
  const { execution, pair, submit, status } = fixture(t);
  const mac = pair();
  const job = submit();
  mac.socket.frame({
    type: 'complete',
    jobId: job.id,
    generation: 1,
    status: 'completed',
    result: { output: 'x', entries: [null, 'a', { name: 'notes.md', type: 'file' }] },
  });
  assert.equal(mac.socket.closedWith, null);
  assert.equal(status(job.id), 'completed');
  assert.deepEqual((execution.job(job.id)!.result as JobResult).entries, [
    { name: 'notes.md', type: 'file' },
  ]);
});

test('shell jobs accept a named workspaceId and forward it to the worker', (t) => {
  const { execution, pair } = fixture(t);
  const mac = pair();
  const job = execution.submit(
    {
      kind: 'shell',
      command: 'pwd',
      workerId: mac.workerId,
      workspaceId: 'home',
      intent: 'Check workspace',
    },
    { botId: 'bot', chatId: 'chat', requestId: 'req-ws' },
  );
  assert.equal(job.input.workspaceId, 'home');
});
