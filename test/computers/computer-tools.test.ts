import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { Execution } from '../../server/execution/execution.ts';
import { ComputerTools } from '../../server/computers/computer-tools.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { ToolChangeResult } from '../../server/computers/computer-tools.ts';
import type { WorkerMessage } from '../../server/execution/index.ts';

type Changed = Extract<ToolChangeResult, { changed: true }>;

class Socket extends EventEmitter {
  readyState = 1;
  messages: unknown[] = [];
  send(m: string) {
    this.messages.push(JSON.parse(m));
  }
  close() {
    this.readyState = 3;
  }
}

function setup(t: TestContext, capabilities = ['workspace:home', 'tool:ms-todo', 'auth:ms-todo']) {
  const db = new DatabaseSync(':memory:');
  const execution = new Execution(db);
  const tools = new ComputerTools(db, execution);
  t.after(() => {
    execution.close();
    db.close();
  });
  const { code } = execution.createEnrollment({
    capabilities,
    botIds: ['*'],
    access: 'off',
  });
  const { workerId } = execution.enroll({ code, name: 'MacBook MacBook' });
  execution.attach(workerId, new Socket());
  execution.receive(
    workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities: [
          'workspace:home',
          'workspace:personal',
          'tool:ms-todo',
          'auth:ms-todo',
          'tool:gog',
          'engine:codex',
        ],
        platform: 'darwin',
      },
    }),
  );
  const worker = () => execution.workers().find((w) => w.id === workerId)!;
  return { db, execution, tools, workerId, worker };
}

test('only the owning account changes a computer’s tools, and only to tools the computer offers', (t) => {
  const { tools, workerId, worker } = setup(t);
  assert.throws(
    () => tools.set('account:partner', { workerId, tools: ['gog'], expectedRevision: 0 }),
    /not found/,
  );
  assert.throws(
    () => tools.set('owner', { workerId, tools: ['gog', 'bash'], expectedRevision: 0 }),
    /doesn’t offer bash/,
  );
  assert.throws(
    () => tools.set('owner', { workerId, tools: ['workspace:home'], expectedRevision: 0 }),
    /doesn’t offer/,
  );
  const { id } = tools.set('owner', {
    workerId,
    tools: ['gog', 'ms-todo'],
    expectedRevision: 0,
  }) as Changed;
  assert.throws(() => tools.undo('account:partner', { workerId, id }), /not found/);
  tools.set('owner', { workerId, tools: [], expectedRevision: id });
  assert.deepEqual(worker().capabilities, ['workspace:home']);
});

test('turning a tool off fences a waiting job that needed it', (t) => {
  const { execution, tools, workerId } = setup(t);
  execution.receive(
    workerId,
    fake<WorkerMessage>({
      type: 'heartbeat',
      inventory: {
        capabilities: ['workspace:home', 'tool:ms-todo', 'auth:ms-todo', 'tool:gog'],
        connectors: { gog: { accounts: ['a@example.com'] } },
      },
    }),
  );
  const { id } = tools.set('owner', {
    workerId,
    tools: ['gog', 'ms-todo'],
    expectedRevision: 0,
  }) as Changed;
  const job = execution.submit(
    {
      kind: 'connector',
      workerId,
      cli: 'gog',
      operation: 'drive_search',
      account: 'a@example.com',
      params: { query: 'x' },
    },
    { botId: 'bot', chatId: 'chat', requestId: 'r' },
  );
  assert.equal(job.status, 'running');
  tools.set('owner', { workerId, tools: ['ms-todo'], expectedRevision: id });
  assert.ok(['cancelling', 'cancelled'].includes(execution.job(job.id)!.status));
});

test('enabling To Do grants its advertised workspace and undo removes only added grants', (t) => {
  const { tools, execution, worker, workerId } = setup(t, ['workspace:home']);
  const canRead = () => execution.canReadTodos('owner', 'desk', 'bot', []);
  assert.equal(canRead(), false);
  const enabled = tools.set('owner', {
    workerId,
    tools: ['ms-todo'],
    expectedRevision: 0,
  });
  assert.ok(enabled.changed);
  assert.deepEqual(worker().capabilities, [
    'workspace:home',
    'workspace:personal',
    'tool:ms-todo',
    'auth:ms-todo',
  ]);
  assert.equal(canRead(), true);
  assert.equal(execution.canReadTodos('other', 'desk', 'bot', []), false);
  const disabled = tools.set('owner', {
    workerId,
    tools: [],
    expectedRevision: enabled.id,
  });
  assert.ok(disabled.changed);
  assert.deepEqual(worker().capabilities, ['workspace:home']);
  const restored = tools.undo('owner', { workerId, id: disabled.id });
  assert.ok(restored.changed);
  assert.equal(canRead(), true);
  tools.undo('owner', { workerId, id: restored.id });
  assert.deepEqual(worker().capabilities, ['workspace:home']);
});
test('a pre-existing personal workspace survives To Do disable', (t) => {
  const { tools, worker, workerId } = setup(t, ['workspace:personal']);
  const enabled = tools.set('owner', {
    workerId,
    tools: ['ms-todo'],
    expectedRevision: 0,
  });
  assert.ok(enabled.changed);
  tools.set('owner', { workerId, tools: [], expectedRevision: enabled.id });
  assert.deepEqual(worker().capabilities, ['workspace:personal']);
});

test('saving an already enabled To Do tool repairs its missing workspace and a disconnected worker is ineligible', (t) => {
  const { tools, execution, workerId } = setup(t);
  const canRead = () => execution.canReadTodos('owner', 'desk', 'bot', []);
  assert.equal(canRead(), false);
  assert.equal(
    tools.set('owner', { workerId, tools: ['ms-todo'], expectedRevision: 0 }).changed,
    true,
  );
  assert.equal(canRead(), true);
  execution.connections.delete(workerId);
  assert.equal(canRead(), false);
});
