import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { Execution } from '../../server/execution/execution.ts';
import { fake } from '../support/fake.ts';
import { localSkillId, skillSummaryDigest } from '../../workers/protocol/skill-inventory.ts';
import type { TestContext } from 'node:test';
import type {
  DispatchedJob,
  JobRequest,
  JobResult,
  NoComputerResult,
  WorkerMessage,
} from '../../server/execution/index.ts';

type Sent = { type: string; generation?: number; job: DispatchedJob };

class Socket extends EventEmitter {
  readyState = 1;
  messages: Sent[] = [];
  send(message: string) {
    this.messages.push(JSON.parse(message));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}
function fixture(t: TestContext, { maxJobMs = 1000 } = {}) {
  const db = new DatabaseSync(':memory:');
  let now = 100_000;
  const execution = new Execution(db, { now: () => now, maxJobMs });
  t.after(() => {
    execution.close();
    db.close();
  });
  const pair = (name: string, capabilities: string[], memory = 10, bots = ['bot']) => {
    const { code } = execution.createEnrollment({ capabilities, botIds: bots });
    const identity = execution.enroll({ code, name });
    const socket = new Socket();
    execution.attach(identity.workerId, socket);
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'hello',
        version: 1,
        inventory: {
          capabilities,
          platform: 'test',
          resources: { freeMemory: memory, cpuLoad: 0 },
        },
      }),
    );
    return { ...identity, socket };
  };
  const submit = (requestId = 'one', extra: Partial<JobRequest> = {}) =>
    execution.submit(
      { kind: 'command', command: 'mxr', args: ['unread'], workspaceId: 'home', ...extra },
      { botId: 'bot', chatId: 'chat', requestId },
    );
  return {
    db,
    execution,
    pair,
    submit,
    advance: (ms: number) => {
      now += ms;
      execution.tick();
    },
  };
}

test('enrollment is one-use and workers never disclose credential hashes or gain owner access', (t) => {
  const { execution } = fixture(t);
  const entry = execution.createEnrollment({
    capabilities: ['tool:node', 'workspace:home'],
    botIds: ['bot'],
  });
  const identity = execution.enroll({ code: entry.code, name: 'test' });
  assert.throws(() => execution.enroll({ code: entry.code, name: 'again' }), /already used/);
  assert.equal(execution.authenticate(identity.workerId, identity.token), true);
  assert.equal(execution.authenticate(identity.workerId, 'owner-token'), false);
  assert.equal(JSON.stringify(execution.workers()).includes(identity.token), false);
  assert.equal(JSON.stringify(execution.workers()).includes('tokenHash'), false);
  execution.revoke(identity.workerId);
  assert.equal(execution.authenticate(identity.workerId, identity.token), false);
});

test('worker heartbeats preserve only supported metadata and mixed old workers do not report an empty skill installation', (t) => {
  const { execution, pair } = fixture(t);
  const paired = pair('Fixture', ['tool:node', 'workspace:home']);
  assert.equal(
    execution.workers({ includeLocalSkills: true })[0]?.inventory.localSkills,
    undefined,
  );
  const root = '/fixture/skills',
    path = root + '/docs/SKILL.md',
    sha256 = skillSummaryDigest('docs', 'Use when writing docs.');
  const summary = {
    id: localSkillId(root, path, sha256),
    root,
    path,
    sha256,
    name: 'docs',
    description: 'Use when writing docs.',
    source: 'worker-local',
    ownership: 'local-installation',
  };
  const receive = (localSkills: unknown) =>
    execution.receive(
      paired.workerId,
      fake<WorkerMessage>({
        type: 'heartbeat',
        version: 1,
        inventory: { capabilities: ['tool:node', 'workspace:home'], localSkills },
      }),
    );
  receive({
    version: 1,
    status: 'reported',
    checkedAt: 100_000,
    partial: false,
    skills: [{ ...summary, body: 'DO NOT STORE', hooks: ['never-load'] }],
  });
  assert.equal(execution.workers()[0]?.inventory.localSkills, undefined);
  assert.deepEqual(
    execution.workers({ includeLocalSkills: true })[0]?.inventory.localSkills?.skills,
    [summary],
  );
  assert.doesNotMatch(JSON.stringify(execution.workers()), /DO NOT STORE|never-load/);
  receive({ version: 2, skills: [summary] });
  assert.equal(
    execution.workers({ includeLocalSkills: true })[0]?.inventory.localSkills,
    undefined,
  );
  receive(undefined);
  assert.equal(
    execution.workers({ includeLocalSkills: true })[0]?.inventory.localSkills,
    undefined,
  );
});

test('placement requires tools, authentication, files and bot grants before comparing resources', (t) => {
  const { execution, pair, submit } = fixture(t);
  pair('Huge but no mail auth', ['tool:mxr', 'workspace:home'], 1000);
  pair('Wrong bot', ['tool:mxr', 'auth:mxr', 'workspace:home'], 2000, ['other']);
  const mac = pair('Mac', ['tool:mxr', 'auth:mxr', 'workspace:home'], 5);
  const job = submit();
  assert.equal(job.workerId, mac.workerId);
  assert.equal(job.status, 'running');
  assert.equal(mac.socket.messages.filter((m) => m.type === 'execute').length, 1);
  assert.equal(mac.socket.messages.find((m) => m.type === 'execute')!.job.botId, 'bot');
  const placed = execution.events(job.id).find((e) => e.kind === 'placed');
  assert.match(
    JSON.stringify((placed!.payload as { rejected: unknown }).rejected),
    /missing auth:mxr/,
  );
  assert.match(
    JSON.stringify((placed!.payload as { rejected: unknown }).rejected),
    /bot not authorized/,
  );
});

test('duplicates do not repeat dispatch and busy workers queue, then accept waiting work', (t) => {
  const { execution, pair, submit } = fixture(t);
  const mac = pair('Mac', ['tool:mxr', 'auth:mxr', 'workspace:home']);
  const first = submit();
  const second = submit('two');
  assert.equal(submit().id, first.id);
  assert.equal(second.status, 'waiting_resource');
  assert.equal(mac.socket.messages.length, 1);
  execution.receive(
    mac.workerId,
    fake<WorkerMessage>({
      type: 'complete',
      jobId: first.id,
      generation: 1,
      status: 'completed',
      result: { output: 'real task data', exitCode: 0 },
    }),
  );
  assert.equal(execution.job(second.id)!.status, 'running');
  assert.equal(mac.socket.messages.filter((m) => m.type === 'execute').length, 2);
  execution.receive(
    mac.workerId,
    fake<WorkerMessage>({
      type: 'complete',
      jobId: first.id,
      generation: 1,
      status: 'completed',
      result: { output: 'changed' },
    }),
  );
  assert.equal((execution.job(first.id)!.result as JobResult).output, 'real task data');
});

test('offline-only jobs wait and deadline expiry does not replay an uncertain command elsewhere', (t) => {
  const { execution, pair, submit, advance } = fixture(t);
  const waiting = submit();
  assert.equal(waiting.status, 'waiting_worker');
  const mac = pair('Mac', ['tool:mxr', 'auth:mxr', 'workspace:home']);
  execution.tick();
  assert.equal(execution.job(waiting.id)!.workerId, mac.workerId);
  mac.socket.close();
  const other = pair('Another Mac', ['tool:mxr', 'auth:mxr', 'workspace:home']);
  advance(1100);
  assert.equal(execution.job(waiting.id)!.status, 'cancelling');
  assert.equal(other.socket.messages.filter((m) => m.type === 'execute').length, 0);
});

test('nothing a worker reports, neither capabilities nor installed binaries, widens what the owner allowed it', (t) => {
  const { execution, pair, submit } = fixture(t);
  const mac = pair('Mac', ['workspace:home']);
  execution.receive(
    mac.workerId,
    fake<WorkerMessage>({
      type: 'heartbeat',
      inventory: {
        capabilities: ['workspace:home', 'tool:mxr', 'auth:mxr'],
        installed: ['mxr'],
      },
    }),
  );
  const job = submit();
  assert.equal(job.status, 'failed');
  assert.deepEqual((job.result as NoComputerResult).missing, ['tool:mxr', 'auth:mxr']);
});

test('an offline computer that could satisfy the job keeps it waiting, and a revoked one never counts', (t) => {
  const { execution, pair, submit } = fixture(t);
  const mac = pair('Mac', ['tool:mxr', 'auth:mxr', 'workspace:home']);
  mac.socket.close();
  const waiting = submit();
  assert.equal(waiting.status, 'waiting_worker');
  assert.equal(waiting.result, null);
  execution.revoke(mac.workerId);
  pair('Other', ['tool:node', 'workspace:home']);
  const after = submit('after-revoke');
  assert.equal(after.status, 'failed');
  assert.equal((after.result as NoComputerResult).code, 'no_eligible_computer');
  assert.deepEqual((after.result as NoComputerResult).missing, ['tool:mxr', 'auth:mxr']);
});

test('delegation cannot expand a parent bot worker grant', (t) => {
  const { execution, pair } = fixture(t);
  pair('Only child allowed', ['tool:node', 'workspace:home'], 10, ['child']);
  const job = execution.submit(
    { kind: 'command', command: 'node', args: ['--version'], workspaceId: 'home' },
    {
      botId: 'child',
      chatId: 'child-chat',
      requestId: 'one',
      authorizingBotIds: ['parent', 'child'],
    },
  );
  assert.equal(job.status, 'waiting_worker');
  assert.match(job.reason, /bot not authorized/);
});

test('native sessions retain machine and chat affinity, with independent session identities', (t) => {
  const { execution, pair } = fixture(t);
  const caps = ['workspace:home', 'engine:claude', 'auth:claude'];
  const mac = pair('Mac', caps, 10);
  const input: JobRequest = {
    kind: 'agent',
    engine: 'claude',
    workspaceId: 'home',
    prompt: 'Review test files',
  };
  const first = execution.submit(input, { botId: 'bot', chatId: 'chat', requestId: 'one' });
  assert.throws(
    () => execution.submit(input, { botId: 'bot', chatId: 'chat', requestId: 'two' }),
    /active session/,
  );
  execution.receive(
    mac.workerId,
    fake<WorkerMessage>({
      type: 'complete',
      jobId: first.id,
      generation: 1,
      status: 'completed',
      result: { engine: 'claude', sessionId: 'native-one', output: 'review' },
    }),
  );
  pair('Bigger machine', caps, 1000);
  const followup = execution.submit(input, { botId: 'bot', chatId: 'chat', requestId: 'three' });
  assert.equal(followup.workerId, mac.workerId);
  assert.equal(mac.socket.messages.at(-1)!.job.sessionId, 'native-one');
});

test('foreign job outcomes, stale generations and malformed args are rejected', (t) => {
  const { execution, pair, submit } = fixture(t);
  const caps = ['tool:mxr', 'auth:mxr', 'workspace:home'];
  const mac = pair('Mac', caps);
  const foreign = pair('Other', caps, 1);
  const job = submit();
  assert.doesNotThrow(() =>
    execution.receive(
      foreign.workerId,
      fake<WorkerMessage>({ type: 'complete', jobId: job.id, generation: 1, status: 'completed' }),
    ),
  );
  assert.doesNotThrow(() =>
    execution.receive(
      mac.workerId,
      fake<WorkerMessage>({ type: 'complete', jobId: job.id, generation: 2, status: 'completed' }),
    ),
  );
  assert.equal(
    execution.job(job.id)!.status,
    'running',
    'Foreign/stale receipts never mutate the operation or create a reconnect storm.',
  );
  assert.throws(() => submit('malformed', { args: { constructor: 'x' } }), /array of strings/);
  assert.throws(() => submit('malformed', { args: ['a\0b'] }), /array of strings/);
  assert.throws(() => submit('one', { args: ['changed'] }), /different operation/);
});

test('worker sequence replay is deduplicated and cancellation completion is honest', (t) => {
  const { execution, pair, submit } = fixture(t);
  const mac = pair('Mac', ['tool:mxr', 'auth:mxr', 'workspace:home']);
  const job = submit();
  const event = {
    type: 'event',
    jobId: job.id,
    generation: 1,
    sequence: 1,
    eventType: 'output',
    payload: { text: 'hello' },
  };
  execution.receive(mac.workerId, event);
  execution.receive(mac.workerId, event);
  assert.equal(execution.events(job.id).filter((e) => e.workerSequence === 1).length, 1);
  execution.cancel(job.id);
  assert.equal(execution.job(job.id)!.status, 'cancelling');
  execution.receive(
    mac.workerId,
    fake<WorkerMessage>({
      type: 'complete',
      jobId: job.id,
      generation: 1,
      status: 'completed',
      result: { output: 'submitted before cancel' },
    }),
  );
  assert.equal(execution.job(job.id)!.status, 'needs_review');
});

test('Stop sends the worker one cancel frame, and the outbox repeats it only after two quiet seconds', (t) => {
  const { execution, pair, submit, advance } = fixture(t, { maxJobMs: 60_000 });
  const mac = pair('Mac', ['tool:mxr', 'auth:mxr', 'workspace:home']);
  const job = submit();
  const cancels = () => mac.socket.messages.filter((m) => m.type === 'cancel').length;
  execution.receive(
    mac.workerId,
    fake<WorkerMessage>({ type: 'receipt', jobId: job.id, generation: 1, status: 'running' }),
  );
  advance(5000);
  execution.cancel(job.id);
  assert.equal(cancels(), 1);
  execution.tick();
  execution.tick();
  advance(1000);
  assert.equal(cancels(), 1, 'one Stop is one frame');
  advance(1500);
  assert.equal(cancels(), 2, 'a worker that has not answered is asked again after the two seconds');
});

test('collected worker files become immutable artifacts with distinct IDs despite identical names', (t) => {
  const { execution, pair } = fixture(t);
  const mac = pair('Mac', ['file:read', 'workspace:home']);
  const input: JobRequest = {
    kind: 'file',
    action: 'read',
    path: 'report.txt',
    workspaceId: 'home',
  };
  const ids: string[] = [];
  for (const [requestId, content] of [
    ['one', 'primary report'],
    ['two', 'copy report'],
  ] as const) {
    const job = execution.submit(input, { botId: 'bot', chatId: 'chat', requestId });
    execution.receive(
      mac.workerId,
      fake<WorkerMessage & { result: { encoding: string } }>({
        type: 'complete',
        jobId: job.id,
        generation: 1,
        status: 'completed',
        result: {
          name: 'report.txt',
          encoding: 'base64',
          data: Buffer.from(content).toString('base64'),
        },
      }),
    );
    const finished = execution.job(job.id)!;
    ids.push((finished.result as JobResult).artifact!.id);
    assert.equal((finished.result as JobResult).output, content);
    assert.equal((finished.result as JobResult).data, undefined);
    assert.equal(
      Buffer.from(execution.artifact((finished.result as JobResult).artifact!.id)!.data).toString(),
      content,
    );
  }
  assert.notEqual(ids[0], ids[1]);
  assert.equal(execution.artifacts('chat').length, 2);
  assert.throws(
    () =>
      execution.submit(
        { ...input, path: '../credentials' },
        { botId: 'bot', chatId: 'chat', requestId: 'escape' },
      ),
    /inside/,
  );
});

test('durable outbox recovers a lost execute message with the same operation and generation', (t) => {
  const { db, execution, pair, submit } = fixture(t);
  const mac = pair('Mac', ['tool:mxr', 'auth:mxr', 'workspace:home']);
  const job = submit();
  db.prepare('UPDATE execution_jobs SET dispatchedAt=0 WHERE id=?').run(job.id);
  execution.tick();
  const deliveries = mac.socket.messages.filter((m) => m.type === 'execute');
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[0]!.job.id, deliveries[1]!.job.id);
  assert.equal(deliveries[0]!.generation, deliveries[1]!.generation);
  execution.receive(
    mac.workerId,
    fake<WorkerMessage>({ type: 'receipt', jobId: job.id, generation: 1, status: 'running' }),
  );
  db.prepare('UPDATE execution_jobs SET dispatchedAt=0 WHERE id=?').run(job.id);
  execution.tick();
  assert.equal(
    mac.socket.messages.filter((m) => m.type === 'execute').length,
    2,
    'A received operation does not need further dispatch',
  );
});

test('revocation settles unknown work for review, and native affinity resets only after owner confirmation', (t) => {
  const { execution, pair } = fixture(t);
  const caps = ['workspace:home', 'engine:claude', 'auth:claude'];
  const mac = pair('Mac', caps);
  const input: JobRequest = {
    kind: 'agent',
    engine: 'claude',
    workspaceId: 'home',
    prompt: 'Read',
  };
  const first = execution.submit(input, { botId: 'bot', chatId: 'chat', requestId: 'one' });
  execution.receive(
    mac.workerId,
    fake<WorkerMessage>({
      type: 'complete',
      jobId: first.id,
      generation: 1,
      status: 'completed',
      result: { engine: 'claude', sessionId: 'old-session', exitCode: 0 },
    }),
  );
  const active = execution.submit(input, { botId: 'bot', chatId: 'chat', requestId: 'two' });
  execution.revoke(mac.workerId);
  assert.equal(execution.job(active.id)!.status, 'needs_review');
  const replacement = pair('Replacement', caps);
  assert.throws(
    () => execution.submit(input, { botId: 'bot', chatId: 'chat', requestId: 'three' }),
    /revoked worker/,
  );
  assert.throws(
    () => execution.resetSession({ chatId: 'chat', engine: 'claude', workspaceId: 'home' }),
    /Confirm/,
  );
  execution.resetSession({
    chatId: 'chat',
    engine: 'claude',
    workspaceId: 'home',
    confirmed: true,
  });
  const fresh = execution.submit(input, { botId: 'bot', chatId: 'chat', requestId: 'four' });
  assert.equal(fresh.workerId, replacement.workerId);
  assert.equal(replacement.socket.messages.at(-1)!.job.sessionId, undefined);
  assert.equal(
    (execution.job(first.id)!.result as JobResult).sessionId,
    'old-session',
    'Historical native context references remain in job history.',
  );
});

test('failed first turns never pin phantom sessions and successful explicit models are inherited on follow-up', (t) => {
  const { execution, pair } = fixture(t);
  const mac = pair('Mac', ['workspace:home', 'engine:claude', 'auth:claude']);
  const input: JobRequest = {
    kind: 'agent',
    engine: 'claude',
    workspaceId: 'home',
    prompt: 'Read',
    model: 'test-model',
  };
  const first = execution.submit(input, { botId: 'bot', chatId: 'chat', requestId: 'one' });
  execution.receive(
    mac.workerId,
    fake<WorkerMessage>({
      type: 'complete',
      jobId: first.id,
      generation: 1,
      status: 'failed',
      result: { engine: 'claude', sessionId: 'never-created', exitCode: 1 },
    }),
  );
  const second = execution.submit(input, { botId: 'bot', chatId: 'chat', requestId: 'two' });
  assert.equal(mac.socket.messages.at(-1)!.job.sessionId, undefined);
  execution.receive(
    mac.workerId,
    fake<WorkerMessage>({
      type: 'complete',
      jobId: second.id,
      generation: 1,
      status: 'completed',
      result: { engine: 'claude', sessionId: 'real-session', exitCode: 0 },
    }),
  );
  const { model: _model, ...followup } = input;
  execution.submit(followup, { botId: 'bot', chatId: 'chat', requestId: 'three' });
  assert.equal(mac.socket.messages.at(-1)!.job.model, 'test-model');
  assert.equal(mac.socket.messages.at(-1)!.job.sessionId, 'real-session');
});

test('file read refusal hints computer_run when an online full-access worker owns the workspace', (t) => {
  const { execution } = fixture(t);
  const caps = ['workspace:repo', 'general:exec', 'exec:general'];
  const { code } = execution.createEnrollment({
    capabilities: ['workspace:repo', 'general:exec'],
    botIds: ['bot'],
    access: 'full',
  });
  const identity = execution.enroll({ code, name: 'Workbox' });
  const socket = new Socket();
  execution.attach(identity.workerId, socket);
  execution.receive(
    identity.workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities: caps,
        platform: 'linux',
        resources: { freeMemory: 10, cpuLoad: 0 },
      },
    }),
  );
  const job = execution.submit(
    { kind: 'file', action: 'read', path: 'package.json', workspaceId: 'repo' },
    { botId: 'bot', chatId: 'chat', requestId: 'file-fallback' },
  );
  const finished = execution.job(job.id)!;
  assert.equal(finished.status, 'failed');
  assert.match(finished.reason ?? '', /No paired computer is allowed to provide file:read/);
  assert.match(finished.reason ?? '', /computer_run/);
  assert.match(finished.reason ?? '', /Workbox/);
});
