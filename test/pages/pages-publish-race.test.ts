import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join, sep } from 'node:path';
import { once } from 'node:events';
import { runTools } from '../support/run-tools-fixture.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { Access } from '../../server/access/index.ts';
import type { Runtime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';

type Settled = { page?: unknown; error?: { status?: number; stack?: string; message: string } };

const pagesConfig = { pages: { host: 'pages.test', appOrigin: 'http://127.0.0.1' } };

function holdRemoval(t: TestContext, suffix: string) {
  const original = fs.rm;
  let reached!: () => void, release!: () => void;
  const atGate = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = false,
    directory: string | null = null;
  fs.rm = async (
    target: Parameters<typeof original>[0],
    ...rest: [Parameters<typeof original>[1]?]
  ) => {
    if (!held && String(target).endsWith(suffix)) {
      held = true;
      directory = String(target).slice(0, -suffix.length);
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
  return { atGate, release, restore, directory: () => directory! };
}

async function world(t: TestContext) {
  const { runtime, results } = await runTools(
    t,
    [['show_html', { title: 'Steps', html: '<p>8,140 a day</p>' }]],
    pagesConfig,
  );
  const access = fake<Access>({
    identity: async () => ({ accountId: 'bk', context: 'ctx', owner: true }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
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
  const [chat] = runtime.store.chats();
  return { runtime, post, chat: chat!, callId: results[0]!.toolCallId };
}

const pageRows = (runtime: Runtime) =>
  (runtime.store.db.prepare('SELECT COUNT(*) AS n FROM pages').get() as { n: number }).n +
  (runtime.store.db.prepare('SELECT COUNT(*) AS n FROM page_versions').get() as { n: number }).n;
const entries = async (directory: string) =>
  (
    await readdir(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    })
  ).filter((name) => !name.startsWith('.'));

test('Make a page still writing its files when the bot is deleted answers that the page went with its bot, and leaves nothing', async (t) => {
  const { runtime, post, chat, callId } = await world(t);
  const hold = holdRemoval(t, `${sep}.1.tmp`);

  const making = post(`/api/v1/chats/${chat.id}/pages`, { context: 'ctx', callId });
  await hold.atGate;
  const botDeleted = await post(`/api/v1/bots/${chat.botId}/delete`, { confirmName: 'Helper' });
  assert.equal(botDeleted.status, 200, JSON.stringify(botDeleted.body));
  hold.release();

  const made = await making;
  assert.equal(made.status, 404, JSON.stringify(made.body));
  assert.match(JSON.stringify(made.body), /deleted, and its pages with it/);
  hold.restore();
  assert.equal(pageRows(runtime), 0, 'no page row outlives its bot');
  const pageDir = join(hold.directory(), '..');
  assert.deepEqual(await entries(pageDir), [], 'no page files outlive their bot');
});

test('a new version still removing old ones when the bot is deleted answers that the page went with its bot, not an internal error', async (t) => {
  const { runtime, post, chat } = await world(t);
  const publish = (page?: string) =>
    runtime.pages.publish({
      account: 'owner',
      botId: chat.botId,
      chatId: chat.id,
      marked: false,
      title: 'Steps',
      markdown: '# Steps',
      ...(page ? { page } : {}),
    });
  const first = await publish();
  for (let version = 2; version <= 20; version += 1) await publish(first.id);
  const hold = holdRemoval(t, join(first.id, '1'));
  const publishing = publish(first.id).then<Settled, Settled>(
    (page) => ({ page }),
    (error) => ({ error }),
  );
  await hold.atGate;
  const botDeleted = await post(`/api/v1/bots/${chat.botId}/delete`, { confirmName: 'Helper' });
  assert.equal(botDeleted.status, 200, JSON.stringify(botDeleted.body));
  hold.release();

  const { page, error } = await publishing;
  assert.equal(page, undefined, 'a page that went with its bot is not reported published');
  assert.equal(error?.status, 404, String(error?.stack ?? error));
  assert.match(error!.message, /deleted, and its pages with it/);
  hold.restore();
  assert.equal(pageRows(runtime), 0);
  assert.deepEqual(
    await entries(hold.directory()),
    [],
    'the held path is <pages>/<id>/1, so this is the pages folder',
  );
});
