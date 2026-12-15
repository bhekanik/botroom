import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Notification } from '@parse/node-apn';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { Type } from '@earendil-works/pi-ai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { voipNotification } from '../../server/notifications/index.ts';
import { callTools } from '../../server/work/call-tools.ts';
import type { WorkToolOptions } from '../../server/work/work-tool-contracts.ts';

type Compiled = Notification & { compile(): string; headers(): Record<string, unknown> };

const topic = 'xyz.planetaryescape.Botroom';
const hexToken = (n: number) => n.toString(16).padStart(64, '0');

test('voipNotification includes optional ringReceipt when supplied', () => {
  const note = voipNotification(
    {
      callId: '11111111-2222-3333-4444-555555555555',
      botName: 'PA',
      expiresAt: 1_800_000_045_000,
      ringReceipt: '0123456789abcdef0123456789abcdef',
    },
    { topic },
  ) as Compiled;
  const payload = JSON.parse(note.compile());
  assert.equal(payload.ringReceipt, '0123456789abcdef0123456789abcdef');
});

test('Calling v2 HTTP: unauthenticated ring-receipt, bot voice, recent calls, schedule snooze & skip', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-calling-v2-'));
  const keyFile = join(dir, 'fixture.p8');
  await writeFile(keyFile, 'fake provider');
  const origin = 'http://localhost:4333';
  const password = 'only-a-test-password-8841';
  const models = createModels();
  models.setProvider(openaiProvider());
  const sentVoip: Record<string, unknown>[] = [];
  const runtime = await createRuntime(dir, {
    keySecret: 'disposable-test-secret-0123456789abcdef',
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    push: {
      apns: {
        config: { keyFile, keyId: 'KEYID12345', teamId: 'TEAMID1234', topic },
        log() {},
        provider: () => ({
          shutdown() {},
          send: async (note, token) => {
            const compiled = note as Compiled;
            if (compiled.headers()['apns-push-type'] === 'voip') {
              sentVoip.push(JSON.parse(compiled.compile()));
            }
            return { sent: [{ device: token }], failed: [] };
          },
        }),
      },
    },
  });
  const access = await createAccess({
    path: join(dir, 'access.sqlite'),
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin: 'owner@example.test',
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await access.close();
    await rm(dir, { recursive: true, force: true });
  });

  const cookiesOf = (res: Response) =>
    res.headers
      .getSetCookie()
      .map((v) => v.split(';')[0])
      .join('; ');
  const req = async (path: string, { json, cookie }: { json?: unknown; cookie?: string } = {}) => {
    const res = await fetch(url + path, {
      method: json === undefined ? 'GET' : 'POST',
      headers: {
        ...(json === undefined ? {} : { 'content-type': 'application/json', origin }),
        ...(cookie ? { cookie } : {}),
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  const ownerCookie = cookiesOf(
    await fetch(url + '/api/access/register', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin,
        'tailscale-user-login': 'owner@example.test',
      },
      body: JSON.stringify({ name: 'BK', email: 'owner@example.test', password }),
    }),
  );

  await req('/api/v1/devices', {
    cookie: ownerCookie,
    json: {
      token: hexToken(11),
      voipToken: hexToken(12),
      platform: 'ios',
      environment: 'production',
      bundleId: topic,
      appBuild: '2026120802',
    },
  });

  const bot = await runtime.createBot({ name: 'PA', instructions: 'Personal assistant' });
  const desk = await runtime.desks.ensure(bot.id, 'owner');
  await req('/api/v1/account/calls', {
    cookie: ownerCookie,
    json: { operationId: '33333333-3333-4333-8333-333333333333', on: true },
  });

  const ringResult = await runtime.calls.ringCall({
    account: 'owner',
    botId: bot.id,
    botName: bot.name,
    chatId: desk.id,
    trigger: 'urgent',
    target: 'receipt-test',
  });
  assert.equal(ringResult.ringed, true);
  const callId = ringResult.call!.id;
  const ringReceipt = sentVoip.at(-1)?.ringReceipt as string;
  assert.equal(typeof ringReceipt, 'string');
  assert.ok(ringReceipt.length >= 16);

  const badReceipt = await fetch(`${url}/api/calls/${callId}/ring-receipt`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ringReceipt: '0'.repeat(32), status: 'rang' }),
  });
  assert.equal(badReceipt.status, 401);

  const okReceipt = await fetch(`${url}/api/calls/${callId}/ring-receipt`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ringReceipt, status: 'rang', at: Date.now() }),
  });
  assert.equal(okReceipt.status, 200);
  const afterReceipt = runtime.calls.read('owner', callId);
  assert.ok(afterReceipt?.ringingAt);

  await req(`/api/v1/calls/${callId}/end`, {
    cookie: ownerCookie,
    json: { reason: 'completed' },
  });

  const list = await req(`/api/v1/bots/${bot.id}/calls`, { cookie: ownerCookie });
  assert.equal(list.status, 200);
  assert.equal(list.body.data.calls.length, 1);
  assert.equal(list.body.data.calls[0].id, callId);

  const voiceSet = await req(`/api/v1/bots/${bot.id}/voice`, {
    cookie: ownerCookie,
    json: {
      operationId: '44444444-4444-4444-8444-444444444444',
      voice: 'aura-2-apollo-en',
    },
  });
  assert.equal(voiceSet.status, 200);
  assert.equal(voiceSet.body.data.voice, 'aura-2-apollo-en');

  const state = await req('/api/v1/state', { cookie: ownerCookie });
  const botRow = state.body.data.bots.find((b: { id: string }) => b.id === bot.id);
  assert.equal(botRow.voice, 'aura-2-apollo-en');

  const voiceClear = await req(`/api/v1/bots/${bot.id}/voice`, {
    cookie: ownerCookie,
    json: {
      operationId: '55555555-5555-4555-8555-555555555555',
      voice: null,
    },
  });
  assert.equal(voiceClear.status, 200);
  assert.equal(voiceClear.body.data.voice, null);

  const sched = runtime.automation.create(
    {
      chatId: desk.id,
      prompt: 'Morning check-in',
      spec: { type: 'daily', time: '09:00', timezone: 'Europe/London', delivery: 'call' },
    },
    { reviewed: true, account: 'owner' },
  );
  const originalDue = sched.nextDue!;

  const snoozed = await req(`/api/v1/schedules/${sched.id}/snooze`, {
    cookie: ownerCookie,
    json: { operationId: '66666666-6666-4666-8666-666666666666', minutes: 30 },
  });
  assert.equal(snoozed.status, 200);
  assert.equal(snoozed.body.data.nextDue, originalDue + 30 * 60_000);

  const skipped = await req(`/api/v1/schedules/${sched.id}/skip`, {
    cookie: ownerCookie,
    json: { operationId: '77777777-7777-4777-8777-777777777777' },
  });
  assert.equal(skipped.status, 200);
  assert.ok(skipped.body.data.nextDue > snoozed.body.data.nextDue);
});

test('urgent calls need permission, input and a consequence, while requested callbacks use the schedule limits', async () => {
  type RegisteredTool = {
    name: string;
    execute: (
      args: Record<string, unknown>,
      api: unknown,
      ctx: unknown,
      chat: { id: string },
      bot: { id: string; name: string },
      capture: unknown,
    ) => Promise<unknown>;
  };
  const created: {
    id: string;
    chatId: string;
    enabled: number;
    spec: { type: string; at?: string; delivery?: string };
  }[] = [];
  let callsOn = true;
  let urgentOn = false;
  let isHuman = true;
  const tools = callTools<RegisteredTool>({
    Type,
    tool: (name, _description, _params, execute) => ({
      name,
      execute: execute as unknown as RegisteredTool['execute'],
    }),
    deps: {
      accountOf: () => 'owner',
      humanTurn: () => isHuman,
      groups: { groupOfChat: () => null },
      calls: {
        accountCallsOn: () => callsOn,
        botCallsOn: () => urgentOn,
        queuedRequestCall: () => null,
        armRequestCall: () => ({ status: 'armed', call: null }),
        ringCall: async () => ({
          ringed: true,
          status: 'ringing',
          call: null,
          ringedDeviceIds: [],
        }),
      },
      automation: {
        list: () => created as never,
        create: ({ chatId, spec }: { chatId: string; spec: unknown }) => {
          const row = {
            id: `cb-${created.length + 1}`,
            chatId,
            enabled: 1,
            spec: spec as { type: string; at?: string; delivery?: string },
          };
          created.push(row);
          return row as never;
        },
      },
    } as unknown as WorkToolOptions<RegisteredTool>['deps'],
  });
  const urgent = tools.find((item) => item.name === 'call_me')!;
  const call = (args: Record<string, unknown>) =>
    urgent.execute(
      { when: 'urgent', ...args },
      { taskId: 'task' },
      {},
      { id: 'chat-1' },
      { id: 'pa', name: 'PA' },
      { run: { id: 'run', rootRunId: 'root' } },
    ) as Promise<{ status: string }>;
  const need = 'Which route should I book?';
  const reason = 'The last departure closes in five minutes.';
  assert.equal((await call({ need })).status, 'use_chat');
  assert.equal((await call({ reason })).status, 'use_chat');
  assert.equal((await call({ reason, need })).status, 'not_enabled');
  urgentOn = true;
  assert.equal((await call({ reason, need })).status, 'ringing');
  const cb = tools.find((item) => item.name === 'call_back_later')!;
  const chat = { id: 'chat-1' };
  const bot = { id: 'pa', name: 'PA' };

  callsOn = false;
  const offRes = (await cb.execute({ minutes: 15 }, {}, {}, chat, bot, {})) as { status: string };
  assert.equal(offRes.status, 'calls_off');

  callsOn = true;
  for (let i = 1; i <= 3; i++) {
    const res = (await cb.execute(
      { minutes: 15 * i, topic: `Check-in ${i}` },
      {},
      {},
      chat,
      bot,
      {},
    )) as { status: string; scheduleId: string };
    assert.equal(res.status, 'scheduled');
    assert.equal(res.scheduleId, `cb-${i}`);
  }
  assert.equal(created[0]!.spec.type, 'once');
  assert.equal(created[0]!.spec.delivery, 'call');

  const fourth = (await cb.execute({ minutes: 60 }, {}, {}, chat, bot, {})) as { status: string };
  assert.equal(fourth.status, 'limit_reached');

  isHuman = false;
  await assert.rejects(async () => {
    await cb.execute({ minutes: 15 }, {}, {}, chat, bot, {});
  }, /Only the person/);
});
