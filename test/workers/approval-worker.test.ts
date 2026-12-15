import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkerAgent } from '../../workers/agent.mjs';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { ReceivedMessage } from '../../workers/agent.mjs';

type AgentJob = Parameters<WorkerAgent['requestApproval']>[0];
type Frame = { type: string; approvalId: string; status?: unknown };

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-approval-journal-'));
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace);
  const config = {
    coordinatorUrl: 'http://127.0.0.1:1',
    name: 'Journal fixture',
    stateDir: join(dir, 'state'),
    workspaces: { scratch: workspace },
    approvals: true,
  };
  const messages: Frame[] = [];
  let worker = new WorkerAgent(config, { send: (message) => messages.push(message as Frame) });
  t.after(() => worker.close());
  const job = fake<AgentJob>({
    id: 'native-a',
    kind: 'agent',
    engine: 'codex',
    workspaceId: 'scratch',
    approvals: true,
    deadline: Date.now() + 5000,
  });
  const controller = new AbortController();
  worker.db.prepare("INSERT INTO jobs(id,generation,status) VALUES (?,1,'running')").run(job.id);
  worker.active = fake<NonNullable<WorkerAgent['active']>>({
    id: job.id,
    controller,
    promise: Promise.resolve(),
  });
  const request: Parameters<WorkerAgent['requestApproval']>[1] = {
    engine: 'codex',
    kind: 'command',
    nativeRequestId: 'rpc-1',
    sessionId: 'native-session',
    details: { command: 'echo fixture', cwd: workspace, reason: 'fixture only' },
  };
  const decide = (frame: Frame, decision: 'allow' | 'deny' = 'allow', extra = {}) =>
    worker.handleMessage(
      fake<ReceivedMessage>({ ...frame, type: 'approval_decision', decision, ...extra }),
    );
  return {
    get worker() {
      return worker;
    },
    job,
    request,
    controller,
    messages,
    decide,
    restart: async () => {
      await worker.close();
      worker = new WorkerAgent(config, { send: (message) => messages.push(message as Frame) });
    },
  };
}

test('worker persists the complete review before send, and accepts one exact decision despite reconnect/ack loss', async (t) => {
  const f = fixture(t);
  let completions = 0;
  const pending = f.worker
    .requestApproval(f.job, f.request, f.controller.signal)
    .then((allowed) => {
      completions++;
      return allowed;
    });
  const frame = f.messages.find((m) => m.type === 'approval_request')!;
  const saved = f.worker.db.prepare('SELECT * FROM approvals WHERE id=?').get(frame.approvalId) as {
    request: string;
    decision: string | null;
  };
  assert.deepEqual(JSON.parse(saved.request), f.request);
  assert.equal(saved.decision, null);
  f.worker.replay();
  assert.deepEqual(f.messages.filter((m) => m.type === 'approval_request')[1], frame);
  await f.decide(frame, 'allow', { generation: 2 });
  await f.decide(frame, 'allow', { fingerprint: 'changed' });
  assert.equal(completions, 0);
  await f.decide(frame);
  assert.equal(await pending, true);
  assert.equal(completions, 1);
  await f.decide(frame);
  await f.decide(frame, 'deny');
  assert.equal(completions, 1);
  assert.equal(
    f.worker.db.prepare('SELECT decision FROM approvals WHERE id=?').get(frame.approvalId)!
      .decision,
    'allow',
  );
  assert.equal(f.messages.filter((m) => m.type === 'approval_ack').length, 2);
  assert.equal((await f.worker.inventory()).capabilities.includes('approval:native'), true);
});

test('denial and cancellation settle only this callback; late grants cannot resurrect it', async (t) => {
  const f = fixture(t);
  const denied = f.worker.requestApproval(f.job, f.request, f.controller.signal);
  const frame = f.messages.find((m) => m.type === 'approval_request')!;
  await f.decide(frame, 'deny');
  assert.equal(await denied, false);
  const cancelled = f.worker.requestApproval(
    f.job,
    { ...f.request, nativeRequestId: 'rpc-2' },
    f.controller.signal,
  );
  const second = f.messages.filter((m) => m.type === 'approval_request').at(-1)!;
  f.controller.abort();
  assert.equal(await cancelled, false);
  await f.decide(second, 'allow');
  assert.notEqual(
    f.worker.db.prepare('SELECT decision FROM approvals WHERE id=?').get(second.approvalId)!
      .decision,
    'allow',
  );
});

test('worker restart reports uncertainty and never reconstructs a native permission callback', async (t) => {
  const f = fixture(t);
  const pending = f.worker.requestApproval(f.job, f.request, f.controller.signal);
  const frame = f.messages.find((m) => m.type === 'approval_request')!;
  await f.restart();
  assert.equal(await pending, false);
  assert.equal(f.worker.row(f.job.id)!.status, 'needs_review');
  assert.equal(
    f.worker.db.prepare('SELECT decision FROM approvals WHERE id=?').get(frame.approvalId)!
      .decision,
    'invalidated',
  );
  await f.decide(frame, 'allow');
  f.messages.length = 0;
  f.worker.replay();
  assert.equal(
    f.messages.some((m) => m.type === 'approval_request'),
    false,
  );
  assert.ok(f.messages.some((m) => m.type === 'complete' && m.status === 'needs_review'));
});

test('local opt-in, dispatch grant, deadline, session and full-review limits fail closed', async (t) => {
  const f = fixture(t);
  assert.equal(
    await f.worker.requestApproval({ ...f.job, approvals: false }, f.request, f.controller.signal),
    false,
  );
  assert.equal(
    await f.worker.requestApproval(
      { ...f.job, deadline: Date.now() - 1 },
      f.request,
      f.controller.signal,
    ),
    false,
  );
  await assert.rejects(
    f.worker.requestApproval(
      { ...f.job, sessionId: 'other-session' },
      f.request,
      f.controller.signal,
    ),
    /session mismatch/,
  );
  await assert.rejects(
    f.worker.requestApproval(
      f.job,
      { ...f.request, details: { command: 'x'.repeat(17 * 1024) } },
      f.controller.signal,
    ),
    /16 KiB/,
  );
  f.worker.config.approvals = false;
  assert.equal(await f.worker.requestApproval(f.job, f.request, f.controller.signal), false);
  assert.equal(
    f.messages.some((m) => m.type === 'approval_request'),
    false,
  );
});
