import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createAccess } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';

type Send = { cookie?: string; method?: string; json?: unknown; body?: BodyInit; type?: string };

const origin = 'http://localhost:4310';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

let shared: ReturnType<typeof build> | null = null;
async function build() {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-conversation-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  const accessPath = join(
    mkdtempSync(join(tmpdir(), 'botroom-conversation-access-')),
    'access.sqlite',
  );
  const access = await createAccess({
    path: accessPath,
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
    await rm(join(accessPath, '..'), { recursive: true, force: true });
  };
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = (path: string, { cookie = '', method = 'GET', json, body, type }: Send = {}) =>
    fetch(url + path, {
      method: json || body ? 'POST' : method,
      headers: {
        ...(json ? { 'content-type': 'application/json' } : type ? { 'content-type': type } : {}),
        ...(json || body || method === 'POST' ? { origin } : {}),
        ...(cookie ? { cookie } : {}),
      },
      ...(json ? { body: JSON.stringify(json) } : body ? { body } : {}),
    });
  const ownerCookie = cookies(
    await fetch(url + '/api/access/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, 'tailscale-user-login': ownerLogin },
      body: JSON.stringify({ name: 'Alex', password }),
    }),
  );
  const invite = await (
    await send('/api/access/invite', {
      json: { email: 'second@example.test' },
      cookie: ownerCookie,
    })
  ).json();
  const second = cookies(
    await send('/api/access/register', {
      json: { invite: new URL(invite.url).hash.slice(8), name: 'Second', password },
    }),
  );
  return { runtime, send, owner: ownerCookie, second, close };
}
after(async () => {
  if (shared) await (await shared).close();
});
const household = async () => (shared ??= build());

test('a file goes in, comes back byte for byte as a download, and is gone after delete; nobody else can reach it', async () => {
  const h = await household();
  const bot = (
    await (
      await h.send('/api/v1/bots', {
        json: { name: 'Filer', instructions: 'Keeps files.' },
        cookie: h.owner,
      })
    ).json()
  ).data;
  const { chatId } = (
    await (await h.send('/api/v1/desks', { json: { botId: bot.id }, cookie: h.owner })).json()
  ).data;
  const id = randomUUID(),
    upload = (cookie: string, body: BodyInit = png, type = 'image/png', name = 'photo.png') =>
      h.send(`/api/v1/chats/${chatId}/attachments?operationId=${id}&name=${name}`, {
        cookie,
        body,
        type,
      });
  assert.equal((await upload('')).status, 401);
  assert.equal((await upload(h.second)).status, 403, 'another account cannot add to this desk');
  const stored = await upload(h.owner);
  assert.equal(stored.status, 201);
  const receipt = (await stored.json()).data;
  assert.equal(receipt.attachmentId, id);
  assert.equal(receipt.resourceId, `attachment:${id}`);
  assert.equal(
    (await (await upload(h.owner)).json()).data.attachmentId,
    id,
    'the same upload again is the same file',
  );

  const path = `/api/v1/resources/${encodeURIComponent(receipt.resourceId)}/content`;
  const download = await h.send(path, { cookie: h.owner });
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
  assert.match(
    download.headers.get('content-disposition')!,
    /^attachment;/,
    'a download, never a page',
  );
  assert.equal(download.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(
    (await h.send(path, { cookie: h.second })).status,
    404,
    'another account sees the same answer as for a file that was never there',
  );
  assert.equal((await h.send(path)).status, 401);

  const opaque = Buffer.alloc(5 * 1024 * 1024, 0x61),
    opaqueId = randomUUID();
  const opaqueUpload = await h.send(
    `/api/v1/chats/${chatId}/attachments?operationId=${opaqueId}&name=budget.xlsx`,
    {
      cookie: h.owner,
      body: opaque,
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    },
  );
  assert.equal(opaqueUpload.status, 201);
  assert.equal((await opaqueUpload.json()).data.inference, 'metadata');
  const opaquePath = `/api/v1/resources/attachment%3A${opaqueId}/content`;
  const opaqueDownload = await h.send(opaquePath, { cookie: h.owner });
  assert.equal(opaqueDownload.headers.get('content-type'), 'application/octet-stream');
  assert.deepEqual(Buffer.from(await opaqueDownload.arrayBuffer()), opaque);
  assert.equal((await h.send(opaquePath, { cookie: h.second })).status, 404);

  assert.equal(
    (
      await h.send(`/api/v1/chats/${chatId}/attachments/${id}/delete`, {
        method: 'POST',
        cookie: h.second,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await h.send(`/api/v1/chats/${chatId}/attachments/${id}/delete`, {
        method: 'POST',
        cookie: h.owner,
      })
    ).status,
    200,
  );
  assert.equal((await h.send(path, { cookie: h.owner })).status, 404);
  assert.equal((await upload(h.owner)).status, 400, 'a deleted id does not come back');
});
