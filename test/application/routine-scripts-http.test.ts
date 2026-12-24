import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  createRoutineScriptsApplication,
  type RoutineScriptsAdapterDeps,
} from '../../server/application/routine-scripts.ts';
import { createHttpApp } from '../../server/http/index.ts';
import { RoutineScriptStore } from '../../server/tools/index.ts';
import { fake } from '../support/fake.ts';
import type { Principal } from '../../server/access/index.ts';
import type { Application } from '../../server/http/route-context.ts';

function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE bots (id TEXT PRIMARY KEY); INSERT INTO bots VALUES ('bot-a'); INSERT INTO bots VALUES ('bot-hidden');",
  );
  const routineScripts = new RoutineScriptStore(db);
  const touches: string[] = [];
  const ops = createRoutineScriptsApplication(
    fake<RoutineScriptsAdapterDeps>({
      runtime: {
        store: {
          bots: () => [
            { id: 'bot-a', name: 'PA' },
            { id: 'bot-hidden', name: 'Hidden' },
          ],
        },
        routineScripts,
        scriptRuns: {
          live: () => [
            {
              name: 'inbox-digest',
              status: 'waiting',
              startedAt: 5,
              wakeAt: 9,
              waitingFor: ['reply'],
            },
          ],
        },
        live: {
          touch(reason?: string) {
            touches.push(reason ?? '');
          },
        },
      },
      privacy: {
        canSeeBot: (account: string, botId: unknown) => account === 'owner' && botId === 'bot-a',
      },
      assertPrincipal: async () => {},
    }),
  );
  const app = createHttpApp(
    fake<Application>({
      position: () => ({}),
      ...ops,
    }),
  );
  const session: Principal = { account: 'owner', accountId: 'owner-id', context: 'session' };
  const token: Principal = {
    account: 'owner',
    accountId: 'owner-id',
    context: 'token',
    token: {
      id: 'tok-1',
      name: 'reader',
      scopes: ['read'],
      bots: null,
    },
  };
  const request = (path: string, init: RequestInit = {}, principal: Principal = session) =>
    app.request(path, init, { principal });
  return { routineScripts, request, token, touches };
}

test('routine script HTTP routes list, inspect, reset state, delete, and enforce auth boundaries', async (t) => {
  const { routineScripts, request, token, touches } = setup(t);
  routineScripts.save('bot-a', 'owner', {
    name: 'inbox-digest',
    description: 'Check inbox and diff against last cursor',
    code: 'return { items: [], nextState: { seen: ["m1"] } };',
  });
  routineScripts.recordRun('bot-a', 'owner', 'inbox-digest', {
    status: 'ok',
    durationMs: 85,
    nextState: { seen: ['m1'] },
  });

  const listRes = await request('/api/v1/bots/bot-a/routine-scripts');
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as {
    data: { scripts: { name: string; hasState: boolean }[] };
  };
  assert.equal(listJson.data.scripts.length, 1);
  assert.equal(listJson.data.scripts[0]!.name, 'inbox-digest');
  assert.equal(listJson.data.scripts[0]!.hasState, true);

  assert.deepEqual((listJson.data.scripts[0] as { live?: unknown }).live, {
    status: 'waiting',
    startedAt: 5,
    wakeAt: 9,
    waitingFor: ['reply'],
  });

  const readRes = await request('/api/v1/bots/bot-a/routine-scripts/inbox-digest');
  assert.equal(readRes.status, 200);
  const readJson = (await readRes.json()) as {
    data: { script: { code: string; state: { seen: string[] } } };
  };
  assert.match(readJson.data.script.code, /nextState/);
  assert.deepEqual(readJson.data.script.state, { seen: ['m1'] });

  const tokenDelete = await request(
    '/api/v1/bots/bot-a/routine-scripts/inbox-digest/delete',
    { method: 'POST' },
    token,
  );
  assert.equal(tokenDelete.status, 403);

  const hiddenBot = await request('/api/v1/bots/bot-hidden/routine-scripts');
  assert.equal(hiddenBot.status, 404);

  const invalidName = await request('/api/v1/bots/bot-a/routine-scripts/Bad%20Name!');
  assert.equal(invalidName.status, 400);

  const resetRes = await request('/api/v1/bots/bot-a/routine-scripts/inbox-digest/reset-state', {
    method: 'POST',
  });
  assert.equal(resetRes.status, 200);
  const resetJson = (await resetRes.json()) as {
    data: { script: { hasState: boolean; state: unknown } };
  };
  assert.equal(resetJson.data.script.hasState, false);
  assert.equal(resetJson.data.script.state, null);

  const deleteRes = await request('/api/v1/bots/bot-a/routine-scripts/inbox-digest/delete', {
    method: 'POST',
  });
  assert.equal(deleteRes.status, 200);
  const deleteJson = (await deleteRes.json()) as { data: { deleted: boolean } };
  assert.equal(deleteJson.data.deleted, true);

  const missingAfter = await request('/api/v1/bots/bot-a/routine-scripts/inbox-digest');
  assert.equal(missingAfter.status, 404);
  assert.deepEqual(touches, ['routine_scripts', 'routine_scripts']);
});
