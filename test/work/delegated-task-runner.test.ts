import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { DelegatedRuns } from '../../server/work/delegated-runs.ts';
import { createDelegatedTaskRunner } from '../../server/work/delegated-task-runner.ts';
import type { PiEntry } from '../../server/conversation/index.ts';

function setup(t: test.TestContext) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  store.db
    .exec(`CREATE TABLE IF NOT EXISTS run_requesters(rootRunId TEXT PRIMARY KEY, account TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS run_origins(runId TEXT PRIMARY KEY, source TEXT NOT NULL, words TEXT NOT NULL);`);
  const pa = store.createBot({
    name: 'PA',
    instructions: 'Assist.',
    provider: 'test',
    model: 'test',
  });
  const dev = store.createBot({
    name: 'DevBot',
    instructions: 'Code.',
    provider: 'test',
    model: 'test',
  });
  store.addChat('parent-1', pa.id, 'PA');
  store.addChat('child-1', dev.id, 'From teammate: fix', 'parent-1');
  const tasks = new DelegatedRuns(store.db);
  tasks.taskGuards = {
    current: () => true,
    parentCurrent: () => true,
    deadline: () => Date.now() + 60_000,
  };
  const seedRoot = (requestId: string) => {
    const rootRun = store.beginRun('parent-1', requestId);
    store.db
      .prepare('INSERT OR REPLACE INTO run_origins(runId, source, words) VALUES (?, ?, ?)')
      .run(rootRun.id, 'owner', 'person');
    store.db
      .prepare('INSERT OR REPLACE INTO run_requesters(rootRunId, account) VALUES (?, ?)')
      .run(rootRun.id, 'owner');
    return rootRun;
  };
  const authorityFor = (rootRunId: string) => ({
    computedAt: Date.now(),
    fromRunId: rootRunId,
    rootRunId,
    requester: 'owner',
    audience: 'owner',
    kind: 'teammate' as const,
    principals: [pa.id, dev.id],
    tools: {},
    authority: 'act' as const,
    grants: [],
    labels: { integrity: 'trusted' as const, confidentiality: 'private' as const },
    computer: 'own' as const,
    expiresAt: Date.now() + 60_000,
  });
  return { store, pa, dev, tasks, seedRoot, authorityFor };
}

test('retrying a teammate task under the same rootRunId submits the new task instead of settling from the prior run', async (t) => {
  const { store, dev, tasks, seedRoot, authorityFor } = setup(t);
  const rootRun = seedRoot('owner-req-1');
  const priorChildRun = store.beginRun('child-1', 'delegate-task-1', { rootRunId: rootRun.id });
  store.finishRun(priorChildRun.id, 'completed');

  const submitted: { chatId: string; requestId: string; text: string }[] = [];
  const entries: PiEntry[] = [
    { id: 'e1', kind: 'botroom.input', data: { runId: priorChildRun.id } },
    {
      id: 'e2',
      model: [{ role: 'assistant', content: [{ type: 'text', text: '' }] }],
    },
  ];
  const task = tasks.openTask({
    rootRunId: rootRun.id,
    parentRunId: rootRun.id,
    parentChatId: 'parent-1',
    targetBotId: dev.id,
    requestId: 'delegate-task-2',
    requester: 'owner',
    goal: 'Retry the UI fix',
    scope: 'desk',
    stopEpoch: 0,
    authority: authorityFor(rootRun.id),
  });
  tasks.attach(task.requestId, 'child-1');

  const runner = createDelegatedTaskRunner({
    store,
    tasks,
    createChat: async () => ({ id: 'child-1' }),
    ownerlessChat: async (id) => ({ id }),
    busy: async () => false,
    submit: async (chatId, text, requestId) => {
      submitted.push({ chatId, requestId, text });
      return { id: requestId, runId: rootRun.id, accepted: true } as never;
    },
    transcript: async () => ({ entries }),
    continueSlice: async () => {},
    accepted: async () => false,
    stop: async () => {},
    delivered: () => {},
    waitingFor: () => false,
    invalidated: () => {},
    clearModel: () => {},
    outcomeFor: () => null,
    runFailure: () => null,
    closing: false,
  });

  await runner.tick();

  assert.equal(submitted.length, 1);
  assert.equal(submitted[0]!.chatId, 'child-1');
  assert.equal(submitted[0]!.requestId, 'delegate-task-2');
  assert.equal(tasks.task('delegate-task-2')!.resultJson, null);
});

test('delegated task falls back to an earlier non-empty assistant reply in the same task when a trailing continuation ends empty', async (t) => {
  const { store, dev, tasks, seedRoot, authorityFor } = setup(t);
  const rootRun = seedRoot('owner-req-2');
  const startRun = store.beginRun('child-1', 'delegate-task-1', { rootRunId: rootRun.id });
  store.finishRun(startRun.id, 'completed');
  const trailingRun = store.beginRun('child-1', 'native-result-1', { rootRunId: rootRun.id });
  store.finishRun(trailingRun.id, 'completed');

  const deliveries: { chatId: string; requestId: string; text: string }[] = [];
  const entries: PiEntry[] = [
    { id: 'e1', kind: 'botroom.input', data: { runId: startRun.id } },
    {
      id: 'e2',
      model: [
        {
          role: 'assistant',
          content: [{ type: 'text', text: 'The command was denied; no code changes were made.' }],
        },
      ],
    },
    { id: 'e3', kind: 'botroom.input', data: { runId: trailingRun.id } },
    {
      id: 'e4',
      model: [{ role: 'assistant', content: [{ type: 'text', text: '' }] }],
    },
  ];
  const task = tasks.openTask({
    rootRunId: rootRun.id,
    parentRunId: rootRun.id,
    parentChatId: 'parent-1',
    targetBotId: dev.id,
    requestId: 'delegate-task-1',
    requester: 'owner',
    goal: 'Check the UI fix',
    scope: 'desk',
    stopEpoch: 0,
    authority: authorityFor(rootRun.id),
  });
  tasks.attach(task.requestId, 'child-1');
  tasks.started(task.requestId);

  const runner = createDelegatedTaskRunner({
    store,
    tasks,
    createChat: async () => ({ id: 'child-1' }),
    ownerlessChat: async (id) => ({ id }),
    busy: async () => false,
    submit: async (chatId, text, requestId) => {
      deliveries.push({ chatId, requestId, text });
      return { id: requestId, runId: rootRun.id, accepted: true } as never;
    },
    transcript: async () => ({ entries }),
    continueSlice: async () => {},
    accepted: async () => true,
    stop: async () => {},
    delivered: () => {},
    waitingFor: () => false,
    invalidated: () => {},
    clearModel: () => {},
    outcomeFor: () => null,
    runFailure: () => null,
    closing: false,
  });

  await runner.tick();

  const settled = tasks.task('delegate-task-1')!;
  assert.equal(settled.status, 'completed');
  const result = tasks.resultFor('delegate-task-1') as { status: string; reply: string };
  assert.equal(result.status, 'completed');
  assert.equal(result.reply, 'The command was denied; no code changes were made.');
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0]!.chatId, 'parent-1');
});
