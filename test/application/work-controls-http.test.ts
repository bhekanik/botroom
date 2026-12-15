import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkControlApplication } from '../../server/application/work-controls.ts';
import type { WorkControlPort } from '../../server/application/work-controls.ts';
import type { WorkItem } from '../../server/work/index.ts';
import { createHttpApp } from '../../server/http/app.ts';
import { ApplicationFailure, routeScopes } from '../../server/access/index.ts';
import type { Principal } from '../../server/access/index.ts';
import { fake } from '../support/fake.ts';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createRuntime } from '../../server/runtime/index.ts';
import { composeApplication } from '../../server/entry/applications.ts';

const owner: Principal = { account: 'owner', accountId: 'owner-id', context: 'session' };
const command = { operationId: randomUUID(), expectedRevision: 7 };
const item: WorkItem = {
  id: 'work',
  botId: 'bot',
  account: 'owner',
  chatId: 'chat',
  title: 'Compare fares',
  kind: 'goal',
  status: 'paused',
  doneWhen: 'Save the comparison',
  nextAction: 'Read fares',
  nextActionAt: null,
  waitingOn: null,
  authority: 'read' as const,
  priority: 0,
  evidence: 'Saved first comparison',
  revision: 8,
  source: 'human',
  created: 1,
  updated: 2,
  closed: null,
  lastRunId: 'run',
  lastOutcome: 'wait',
};

function fixture(port: Partial<WorkControlPort> = {}) {
  const calls: unknown[] = [];
  const pause: WorkControlPort['pause'] = async (...args) => {
    calls.push(args);
    if (args[0] !== 'owner' || args[1] !== 'work')
      throw Object.assign(new Error('Work item not found.'), { status: 404 });
    return { item };
  };
  const application = createWorkControlApplication({
    assertPrincipal: async (principal) => {
      if (principal.context === 'revoked')
        throw new ApplicationFailure('operation_denied', 'Sign in again.');
    },
    workControls: {
      pause,
      resume: pause,
      canControl: (account, id) => account === 'owner' && id === 'work',
      ...port,
    },
  });
  const app = createHttpApp(
    fake<Parameters<typeof createHttpApp>[0]>({
      ...application,
      position: () => null,
    }),
  );
  const request = (action: string, body: unknown = command, principal: Principal = owner) =>
    app.request(
      `/api/v1/work-items/work/${action}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      { principal },
    );
  return { app, application, calls, request };
}

test('pause and resume forward the same operation identity and revision to the trusted facade', async () => {
  const f = fixture({ canControl: () => false });
  for (const action of ['pause', 'resume']) {
    const response = await f.request(action);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.item.status, 'paused');
    assert.equal(body.data.item.evidence, item.evidence);
    assert.equal(body.data.item.canControl, false);
    assert.equal(body.meta.contractVersion, '1');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.deepEqual(f.calls, [
    ['owner', 'work', command],
    ['owner', 'work', command],
  ]);
});

test('tokens, revoked sessions and foreign items cannot receive work details', async () => {
  const f = fixture();
  const token = {
    ...owner,
    token: { id: 't', name: 'test', scopes: ['read', 'chat'], bots: null },
  };
  for (const action of ['pause', 'resume']) {
    assert.equal(routeScopes('POST', `/api/v1/work-items/work/${action}`), null);
    assert.equal((await f.request(action, command, token)).status, 403);
    assert.equal((await f.request(action, command, { ...owner, context: 'revoked' })).status, 403);
    const foreign = await f.request(action, command, { ...owner, account: 'sharee' });
    assert.equal(foreign.status, 404);
    assert.doesNotMatch(await foreign.text(), /Compare fares|Saved first/);
  }
  assert.equal(f.calls.length, 2);
});

test('strict bodies reject missing revisions, extra authority and malformed identities before port effects', async () => {
  const f = fixture();
  for (const body of [
    {},
    { ...command, expectedRevision: -1 },
    { ...command, expectedRevision: 1.5 },
    { ...command, operationId: 'not-a-uuid' },
    { ...command, account: 'owner' },
    { ...command, assertResume: true },
    { operationId: command.operationId },
  ])
    assert.equal((await f.request('pause', body)).status, 400);
  assert.equal(f.calls.length, 0);
});

test('async domain refusals keep useful messages and HTTP codes instead of becoming 500', async () => {
  for (const [status, message, apiCode] of [
    [403, 'Access expired. Ask for a new approval in the conversation.', 'authority_expired'],
    [409, 'Work changed. Reload work before trying again.', 'revision'],
    [400, 'This goal ended. Start a new goal in the conversation.', 'goal_ended'],
  ] as const) {
    const f = fixture({
      resume: async () => {
        throw Object.assign(new Error(message), { status, apiCode });
      },
    });
    const response = await f.request('resume');
    assert.equal(response.status, status);
    const body = await response.json();
    assert.equal(body.error.message, message);
    assert.equal(body.error.reason, apiCode);
  }
});

test('query, content type, broken JSON and oversized bodies fail before control effects', async () => {
  const f = fixture();
  const path = '/api/v1/work-items/work/pause';
  for (const [url, contentType, body, status] of [
    [`${path}?account=owner`, 'application/json', JSON.stringify(command), 400],
    [path, 'text/plain', '{}', 415],
    [path, 'application/json', '{', 400],
    [path, 'application/json', 'x'.repeat(65537), 413],
  ] as const)
    assert.equal(
      (
        await f.app.request(
          url,
          { method: 'POST', headers: { 'content-type': contentType }, body },
          { principal: owner },
        )
      ).status,
      status,
    );
  assert.equal(f.calls.length, 0);
});

test('the entry application connects session-only Work routes to the real runtime owner', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'work-controls-http-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(directory, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'HTTP Work fixture' }, 'owner');
  const desk = await runtime.desks.ensure(bot.id, 'owner');
  const seed = runtime.store.beginRun(desk.id, 'http-work-fixture')!;
  runtime.requesters.recordRun(seed.id, 'owner');
  const work = runtime.workItems.open(
    desk.id,
    'owner',
    { title: 'Retained fixture', doneWhen: 'Return the checked total.' },
    { chatId: desk.id, account: 'owner', runId: seed.id, taskId: 'fixture-item', stopEpoch: 0 },
  ).item;
  runtime.store.finishRun(seed.id, 'completed');
  const snapshot = await runtime.snapshot(desk.id, 'owner');
  assert.equal(snapshot.work.find((item) => item.id === work.id)?.canControl, true);
  const principalChecks = new WeakMap<Principal, () => Promise<boolean>>();
  principalChecks.set(owner, async () => true);
  const foreign: Principal = { ...owner, account: 'account:foreign' };
  principalChecks.set(foreign, async () => true);
  const application = composeApplication({
    runtime,
    privacy: runtime.privacy,
    access: undefined,
    principalChecks,
  });
  assert.ok(application);
  const app = createHttpApp(application);
  const pause = { operationId: randomUUID(), expectedRevision: work.revision };
  const request = (principal: Principal, input = pause) =>
    app.request(
      `/api/v1/work-items/${work.id}/pause`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      },
      { principal },
    );
  const denied = await request(foreign);
  assert.equal(denied.status, 400);
  assert.doesNotMatch(await denied.text(), /Retained fixture|checked total/);
  const origin = runtime.workItems.executions.origin(work.id);
  assert.ok(origin);
  runtime.store.db
    .prepare('DELETE FROM work_item_execution_origins WHERE workItemId=?')
    .run(work.id);
  assert.equal((await request(owner)).status, 400);
  const unchanged = runtime.workItems.row(work.id, { botId: bot.id, account: 'owner' });
  assert.equal(unchanged.status, 'open');
  assert.equal(unchanged.revision, work.revision);
  runtime.store.db
    .prepare('INSERT INTO work_item_execution_origins(workItemId,record,botId) VALUES (?,?,?)')
    .run(work.id, JSON.stringify(origin), bot.id);
  const response = await request(owner);
  assert.equal(response.status, 200);
  const paused = (await response.json()).data.item;
  assert.equal(paused.status, 'paused');
  assert.equal(paused.canControl, true);
  const panel = await app.request(`/api/v1/workspace?chat=${desk.id}`, {}, { principal: owner });
  assert.equal(panel.status, 200);
  const workspace = (await panel.json()).data;
  const retained = workspace.work.find((item: { id: string }) => item.id === work.id);
  assert.equal(retained?.status, 'paused');
  assert.equal(retained?.canControl, true);
  assert.equal(
    runtime.workItems.row(work.id, { botId: bot.id, account: 'owner' }).status,
    'paused',
  );
  assert.equal((await request(owner)).status, 200);
  assert.equal(
    runtime.workItems.row(work.id, { botId: bot.id, account: 'owner' }).revision,
    paused.revision,
  );
  runtime.workItems.stop(work.id, 'owner');
  const stopped = await runtime.snapshot(desk.id, 'owner');
  assert.equal(stopped.work.find((item) => item.id === work.id)?.canControl, false);
});
