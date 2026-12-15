import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { Execution } from '../../server/execution/execution.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { Job, JobRequest, WorkerMessage } from '../../server/execution/index.ts';
import type { ReportedResult } from '../../server/execution/job-records.ts';
import type { Vault } from '../../server/vault/index.ts';

class Socket extends EventEmitter {
  readyState = 1;
  messages: unknown[] = [];
  send(message: string) {
    this.messages.push(JSON.parse(message));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}
const CAPS = ['tool:mxr', 'auth:mxr', 'workspace:home', 'exec:general'];
function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  let now = 100_000;
  const execution = new Execution(db, { now: () => now, maxJobMs: 1000 });
  t.after(() => {
    execution.close();
    db.close();
  });
  const pair = (name = 'Mac') => {
    const { code } = execution.createEnrollment({
      capabilities: CAPS,
      botIds: ['bot'],
      access: 'full',
    });
    const identity = execution.enroll({ code, name });
    const socket = new Socket();
    execution.attach(identity.workerId, socket);
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'hello',
        version: 1,
        inventory: {
          capabilities: CAPS,
          platform: 'test',
          resources: { freeMemory: 10, cpuLoad: 0 },
        },
      }),
    );
    return { ...identity, socket };
  };
  const submit = (requestId: string, extra: Partial<JobRequest> = {}) =>
    execution.submit(
      { kind: 'command', command: 'mxr', args: ['unread'], workspaceId: 'home', ...extra },
      { botId: 'bot', chatId: 'chat', requestId },
    );
  const settle = (
    worker: { workerId: string },
    job: Job,
    status: string,
    result: Partial<ReportedResult> = {},
  ) =>
    execution.receive(
      worker.workerId,
      fake<WorkerMessage>({
        type: 'complete',
        jobId: job.id,
        generation: execution.job(job.id)!.generation,
        status,
        result,
      }),
    );
  const code = (job: Job) => execution.job(job.id)!.reasonCode;
  return {
    execution,
    pair,
    submit,
    settle,
    code,
    advance: (ms: number) => {
      now += ms;
      execution.tick();
    },
  };
}

test('a job that waits past its deadline fails as deadline, and its dependant is cancelled as prerequisite_not_completed', (t) => {
  const { execution, submit, code, advance } = fixture(t);
  const waiting = submit('waits');
  assert.equal(code(waiting), null, 'a waiting job has no reason yet');
  advance(1100);
  assert.equal(execution.job(waiting.id)!.status, 'failed');
  assert.equal(code(waiting), 'deadline');
  const first = submit('first');
  const dependant = submit('after', { dependsOn: [first.id] });
  execution.cancel(first.id);
  advance(0);
  assert.equal(execution.job(dependant.id)!.status, 'cancelled');
  assert.deepEqual([code(first), code(dependant)], ['cancelled', 'prerequisite_not_completed']);
});

test('a secret that cannot be resolved at dispatch cancels the job as secret_unavailable', (t) => {
  const { execution, pair, code } = fixture(t);
  execution.secrets = {
    check: () => {},
    resolve: () => {
      throw new Error('No secret named api_key.');
    },
    redactor: () => null,
  } as unknown as Pick<Vault, 'redactor' | 'check' | 'resolve'>;
  const mac = pair();
  const job = execution.submit(
    {
      kind: 'shell',
      command: 'curl -H "x: {{secret:api_key}}" https://example.com',
      workerId: mac.workerId,
    },
    { botId: 'bot', chatId: 'chat', requestId: 'secret' },
  );
  assert.equal(execution.job(job.id)!.status, 'cancelled');
  assert.equal(code(job), 'secret_unavailable');
});
