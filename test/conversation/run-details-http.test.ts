import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';

const origin = 'http://localhost:4321';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

function stepThenReply() {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    const afterStep = context.messages.some((message) => message.role === 'toolResult');
    const content: AssistantMessage['content'] = afterStep
      ? [{ type: 'text', text: 'It is done.' }]
      : [{ type: 'toolCall', id: 'call-1', name: 'datetime', arguments: {} }];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content,
      stopReason: content[0]!.type === 'toolCall' ? 'toolUse' : 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return models;
}

async function lab(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-run-details-'));
  const runtime = await createRuntime(dir, {
    models: stepThenReply(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  const accessPath = join(dir, 'access.sqlite');
  const access = await createAccess({
    path: accessPath,
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = (
    path: string,
    { auth = {}, json }: { auth?: Record<string, string>; json?: unknown } = {},
  ) =>
    fetch(url + path, {
      method: json ? 'POST' : 'GET',
      headers: { ...(json ? { 'content-type': 'application/json', origin } : {}), ...auth },
      ...(json ? { body: JSON.stringify(json) } : {}),
    });
  const registered = await send('/api/access/register', {
    json: { name: 'Alex', password },
    auth: { 'tailscale-user-login': ownerLogin },
  });
  const owner = { cookie: cookies(registered) };
  const asked = async (botName: string) => {
    const bot = runtime.createBot({ name: botName });
    const chat = await runtime.createChat(bot.id);
    await (
      await runtime.submit(chat.id, 'What is the date?', randomUUID(), null, {
        source: 'owner',
        words: 'person',
      })
    ).wait(ctx);
    return { bot, chat, run: runtime.store.latestRun(chat.id)! };
  };
  return {
    runtime,
    send,
    owner,
    asked,
    bearer: (secret: string) => ({ authorization: `Bearer ${secret}` }),
    tokenFor: async (bots: string[]) =>
      (
        await (
          await send('/api/v1/tokens', {
            json: { name: 'narrow', scopes: ['read'], bots, days: 7 },
            auth: owner,
          })
        ).json()
      ).data.token,
  };
}

test('run.details gives the steps and the answered approvals of a request in the record’s own words, and a narrowed token reaches only its own bots', async (t) => {
  const h = await lab(t);
  const alpha = await h.asked('Alpha'),
    beta = await h.asked('Beta');
  const now = Date.now() + 1;
  const card = (id: string, status: string, kind: string) =>
    h.runtime.store.db
      .prepare(
        'INSERT INTO policy_cards(id,chatId,requestKey,fingerprint,revision,payload,status,deadline,created) VALUES (?,?,?,?,?,?,?,?,?)',
      )
      .run(
        id,
        alpha.chat.id,
        `key-${id}`,
        'f',
        1,
        JSON.stringify({ kind }),
        status,
        now + 60_000,
        now,
      );
  card('allowed-card', 'approved', 'web_read');
  card('denied-card', 'denied', 'secret_fill');
  card('waiting-card', 'pending', 'web_read');
  const send = (path: string, auth: Record<string, string>) => h.send(path, { auth });
  const details = (run: { id: string }, auth: Record<string, string> = h.owner) =>
    send(`/api/v1/runs/${run.id}/details`, auth);
  const ok = await details(alpha.run);
  assert.equal(ok.status, 200);
  const { data } = await ok.json();
  assert.equal(data.runId, alpha.run.id);
  assert.deepEqual(data.steps, [
    { id: 'call-1', name: 'datetime', label: 'Checking the date and time', status: 'done' },
  ]);
  assert.deepEqual(
    data.approvals.map((a: { id: string; verb: string; outcome: string; done: boolean }) => [
      a.id,
      a.verb,
      a.outcome,
      a.done,
    ]),
    [
      ['allowed-card', 'You allowed', 'allowed', true],
      ['denied-card', 'You denied', 'denied', false],
    ],
  );
  assert.equal(data.cost?.tokens > 0, true, 'what the request cost');
  assert.deepEqual((await (await details(beta.run)).json()).data.approvals, []);

  const narrow = h.bearer(await h.tokenFor([alpha.bot.id]));
  assert.equal(
    (await details(alpha.run, narrow)).status,
    200,
    'a token reaches the run of a bot it names',
  );
  const refused = await details(beta.run, narrow);
  assert.equal(refused.status, 404, 'and another bot’s run looks like a run that is not there');
  assert.equal(
    (await (await details({ id: randomUUID() }, narrow)).json()).error.message,
    (await refused.json()).error.message,
  );
  assert.equal(
    (await send(`/api/v1/runs/${alpha.run.id}/details`, {})).status,
    401,
    'no sign-in, no details',
  );
  assert.equal((await send(`/api/v1/runs/${alpha.run.id}/details?x=1`, h.owner)).status, 400);
});
