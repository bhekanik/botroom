import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

import type { Access } from '../../server/access/index.ts';

function holdRemoval(t: TestContext, path: string) {
  const original = fs.rm;
  let reached!: () => void, release!: () => void;
  const atGate = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = false;
  fs.rm = async (
    target: Parameters<typeof original>[0],
    ...rest: [Parameters<typeof original>[1]?]
  ) => {
    if (!held && target === path) {
      held = true;
      reached();
      await gate;
    }
    return original(target, ...rest);
  };
  syncBuiltinESMExports();
  const restore = () => {
    fs.rm = original;
    syncBuiltinESMExports();
  };
  t.after(restore);
  return { atGate, release, restore };
}

test('a page delete still running when its bot is deleted reports the page deleted, not a server error', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-page-delete-race-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  const access = fake<Access>({
    identity: async () => ({ accountId: 'bk', context: 'ctx', owner: true }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown) => {
    const response = await fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  const bot = runtime.createBot({ name: 'Butler', instructions: 'Keeps notes.' });
  const chat = await runtime.createChat(bot.id, 'Notes');
  const page = await runtime.pages.publish({
    account: 'owner',
    botId: bot.id,
    chatId: chat.id,
    title: 'Race page',
    html: '<p>fixture</p>',
    marked: false,
  });
  const hold = holdRemoval(t, join(dir, 'pages', page.id));

  const deleting = post(`/api/v1/pages/${page.id}/delete`, { context: 'ctx' });
  await hold.atGate;
  const botDeleted = await post(`/api/v1/bots/${bot.id}/delete`, { confirmName: 'Butler' });
  assert.equal(botDeleted.status, 200, JSON.stringify(botDeleted.body));
  assert.equal(runtime.pages.row(page.id), null, 'the bot’s deletion took the page row');
  hold.release();

  const deleted = await deleting;
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.deepEqual(
    [deleted.body.data.page.id, deleted.body.data.page.title, deleted.body.data.page.removedReason],
    [page.id, '', 'deleted'],
  );
  assert.equal(typeof deleted.body.data.page.removed, 'number');
  hold.restore();
  assert.equal((await post(`/api/v1/pages/${page.id}/delete`, { context: 'ctx' })).status, 404);
});
