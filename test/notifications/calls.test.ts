import { Push, type PushOptions, type AttentionItem } from '../../server/notifications/index.ts';
import { fake } from '../support/fake.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { Notification } from '@parse/node-apn';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { Devices } from '../../server/identity/devices.ts';
import { Apns, Calls, EventBus, voipNotification } from '../../server/notifications/index.ts';
import { describeSpec, normalizeSpec } from '../../server/work/schedules/schedule-spec.ts';

type Compiled = Notification & { compile(): string; headers(): Record<string, unknown> };

const topic = 'xyz.planetaryescape.Botroom';
const hexToken = (n: number) => n.toString(16).padStart(64, '0');

function setupCallsWorld(
  t: TestContext,
  {
    sendOverride,
    ringingDeadlineMs = 40,
    ringTimeoutMs = 120,
  }: {
    sendOverride?: (
      notification: Notification,
      token: string,
    ) => Promise<{
      sent?: unknown[];
      failed?: { status?: number; response?: { reason?: string } }[];
    }>;
    ringingDeadlineMs?: number;
    ringTimeoutMs?: number;
  } = {},
) {
  const db = new DatabaseSync(':memory:');
  const devices = new Devices({ db });
  const bus = new EventBus();
  const dir = mkdtempSync(join(tmpdir(), 'botroom-calls-'));
  const keyFile = join(dir, 'fixture.p8');
  writeFileSync(
    keyFile,
    generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({
      type: 'pkcs8',
      format: 'pem',
    }),
  );
  let now = 1_800_000_000_000;
  let mutedBotId: string | null = null;
  const sent: {
    token: string;
    headers: Record<string, unknown>;
    payload: Record<string, unknown>;
  }[] = [];
  const logs: { chatId: string | null; kind: string; message: string }[] = [];

  const apns = new Apns({
    devices,
    config: { topic, keyFile, keyId: 'KEYID12345', teamId: 'TEAMID1234' },
    provider: () => ({
      shutdown() {},
      async send(notification: Notification, token: string) {
        const compiled = notification as Compiled;
        if (sendOverride) return sendOverride(notification, token);
        sent.push({
          token,
          headers: compiled.headers(),
          payload: JSON.parse(compiled.compile()),
        });
        return { sent: [{ device: token }], failed: [] };
      },
    }),
    sessionActive: () => true,
    muted: (_account, botId) => botId === mutedBotId,
    now: () => now,
    log: () => {},
  });

  const calls = new Calls({
    db,
    apns,
    bus,
    muted: (_account, botId) => botId === mutedBotId,
    botName: () => 'PA',
    now: () => now,
    log: (chatId, kind, message) => logs.push({ chatId, kind, message }),
    ringingDeadlineMs,
    ringTimeoutMs,
  });

  t.after(() => {
    calls.close();
    apns.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const registerIphone = (n: number, account = 'owner', withVoip = true) =>
    devices.register(account, `sess-${n}`, {
      token: hexToken(n),
      platform: 'ios',
      environment: 'production',
      bundleId: topic,
      appBuild: '2026120801',
      voipToken: withVoip ? hexToken(1000 + n) : null,
    }).data.id;

  return {
    db,
    devices,
    bus,
    apns,
    calls,
    sent,
    logs,
    registerIphone,
    setMutedBot: (id: string | null) => {
      mutedBotId = id;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test('voipNotification sets strict APNs VoIP headers and minimal payload only', () => {
  const note = voipNotification(
    { callId: '11111111-2222-3333-4444-555555555555', botName: 'PA', expiresAt: 1_800_000_045_000 },
    { topic },
  ) as Compiled;
  assert.deepEqual(note.headers(), {
    'apns-priority': 10,
    'apns-expiration': 0,
    'apns-topic': `${topic}.voip`,
    'apns-push-type': 'voip',
  });
  const payload = JSON.parse(note.compile());
  assert.deepEqual(Object.keys(payload).sort(), ['botName', 'callId', 'expiresAt', 'v']);
  assert.equal(payload.v, 1);
  assert.equal(payload.botName, 'PA');
  assert.equal(payload.expiresAt, 1_800_000_045_000);
});

test('dead VoIP token clears voipToken without deleting the device alert registration', async (t) => {
  const w = setupCallsWorld(t, {
    sendOverride: async () => ({
      sent: [],
      failed: [{ status: 410, response: { reason: 'Unregistered' } }],
    }),
  });
  w.calls.setAccountCalls('owner', true);
  w.registerIphone(1);
  const res = await w.calls.ringCall({
    account: 'owner',
    botId: 'pa',
    botName: 'PA',
    chatId: 'chat-1',
    trigger: 'urgent',
    target: 'u-dead',
  });
  assert.equal(res.ringed, false);
  assert.equal(res.status, 'push_failed');
  assert.equal(w.devices.rows('owner').length, 1);
  assert.equal(w.devices.rows('owner')[0]!.voipToken, null);
});

test('ringing deadline sends one fallback alert push; decline sends none; first answer wins', async (t) => {
  const w = setupCallsWorld(t, { ringingDeadlineMs: 30, ringTimeoutMs: 200 });
  w.calls.setAccountCalls('owner', true);
  const dev1 = w.registerIphone(1);
  const dev2 = w.registerIphone(2);

  const first = await w.calls.ringCall({
    account: 'owner',
    botId: 'pa',
    botName: 'PA',
    chatId: 'chat-1',
    trigger: 'urgent',
    target: 'u-1',
    fallbackPush: {
      kind: 'escalation',
      botId: 'pa',
      botName: 'PA',
      tag: 'urgent:chat-1',
      url: '/b/pa',
    },
  });
  assert.equal(first.ringed, true);
  assert.equal(first.ringedDeviceIds.length, 2);
  await new Promise((resolve) => setTimeout(resolve, 60));
  const afterDeadline = w.calls.read('owner', first.call!.id);
  assert.equal(afterDeadline?.status, 'ended');
  assert.equal(afterDeadline?.endReason, 'push_undelivered');
  const fallbackAlerts = w.sent.filter((item) => item.headers['apns-push-type'] === 'alert');
  assert.equal(fallbackAlerts.length, 2);

  w.sent.length = 0;
  const second = await w.calls.ringCall({
    account: 'owner',
    botId: 'pa',
    botName: 'PA',
    chatId: 'chat-1',
    trigger: 'bot_needs_you',
    target: 'card-1',
    fallbackPush: { kind: 'input', botId: 'pa', botName: 'PA', tag: 'c1', url: '/b/pa' },
  });
  assert.equal(second.ringed, true);
  w.calls.reportRinging('owner', second.call!.id);
  const declined = w.calls.decline('owner', second.call!.id);
  assert.equal(declined?.call.endReason, 'declined');
  assert.equal(w.sent.filter((item) => item.headers['apns-push-type'] === 'alert').length, 0);

  const third = await w.calls.ringCall({
    account: 'owner',
    botId: 'pa',
    botName: 'PA',
    chatId: 'chat-1',
    trigger: 'schedule',
    target: 'sched-1',
  });
  assert.equal(third.ringed, true);
  const ans1 = w.calls.answer('owner', third.call!.id, dev1);
  assert.equal(ans1?.outcome, 'accepted');
  const ans1Again = w.calls.answer('owner', third.call!.id, dev1);
  assert.equal(ans1Again?.outcome, 'accepted');
  const ans2 = w.calls.answer('owner', third.call!.id, dev2);
  assert.equal(ans2?.outcome, 'already_answered');
  w.calls.end('owner', third.call!.id, 'completed');
  const ansLate = w.calls.answer('owner', third.call!.id, dev2);
  assert.equal(ansLate?.outcome, 'ended');
});

test('hourly call fuse caps at 4 rings, muted bot never rings, and restart ends active calls', async (t) => {
  const w = setupCallsWorld(t, { ringingDeadlineMs: 10_000, ringTimeoutMs: 20_000 });
  w.calls.setAccountCalls('owner', true);
  w.registerIphone(1);

  for (let i = 1; i <= 4; i++) {
    const r = await w.calls.ringCall({
      account: 'owner',
      botId: 'pa',
      botName: 'PA',
      chatId: 'chat-1',
      trigger: 'urgent',
      target: `fuse-${i}`,
    });
    assert.equal(r.ringed, true, `ring ${i} should succeed`);
    w.calls.decline('owner', r.call!.id);
  }
  const fifth = await w.calls.ringCall({
    account: 'owner',
    botId: 'pa',
    botName: 'PA',
    chatId: 'chat-1',
    trigger: 'urgent',
    target: 'fuse-5',
  });
  assert.equal(fifth.ringed, false);
  assert.equal(fifth.status, 'fuse');
  assert.equal(
    w.logs.some((entry) => entry.kind === 'fault'),
    true,
  );

  w.advance(61 * 60_000);
  w.setMutedBot('pa');
  const muted = await w.calls.ringCall({
    account: 'owner',
    botId: 'pa',
    botName: 'PA',
    chatId: 'chat-1',
    trigger: 'urgent',
    target: 'muted-1',
  });
  assert.equal(muted.ringed, false);
  assert.equal(muted.status, 'muted');

  w.setMutedBot(null);
  const live = await w.calls.ringCall({
    account: 'owner',
    botId: 'pa',
    botName: 'PA',
    chatId: 'chat-1',
    trigger: 'schedule',
    target: 'sched-restart',
  });
  assert.equal(live.ringed, true);
  const restarted = new Calls({ db: w.db, apns: w.apns, bus: w.bus });
  t.after(() => restarted.close());
  const row = restarted.read('owner', live.call!.id);
  assert.equal(row?.status, 'ended');
  assert.equal(row?.endReason, 'server_restart');
});

test('schedule spec normalizes and describes call delivery without breaking message schedules', () => {
  const dailyCall = normalizeSpec(
    { type: 'daily', time: '08:30', delivery: 'call' },
    { timezone: 'Europe/London' },
  );
  assert.deepEqual(dailyCall, {
    type: 'daily',
    time: '08:30',
    timezone: 'Europe/London',
    delivery: 'call',
  });
  assert.equal(describeSpec(dailyCall), 'Daily at 08:30 (Europe/London) · call me');

  const dailyDefault = normalizeSpec(
    { type: 'daily', time: '08:30', delivery: 'message' },
    { timezone: 'Europe/London' },
  );
  assert.deepEqual(dailyDefault, {
    type: 'daily',
    time: '08:30',
    timezone: 'Europe/London',
  });
  assert.equal(describeSpec(dailyDefault), 'Daily at 08:30 (Europe/London)');
});

test('HTTP call routes enforce auth, account isolation, VoIP token rules, and outgoing call lifecycle', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-calls-http-'));
  const keyFile = join(dir, 'fixture.p8');
  await writeFile(keyFile, 'fake provider');
  const origin = 'http://localhost:4332';
  const password = 'only-a-test-password-9274';
  const models = createModels();
  models.setProvider(openaiProvider());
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
          send: async (_n, token) => ({ sent: [{ device: token }], failed: [] }),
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
  const invite = (
    await req('/api/access/invite', { json: { email: 'other@example.test' }, cookie: ownerCookie })
  ).body;
  const otherCookie = cookiesOf(
    await fetch(url + '/api/access/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({
        name: 'Other',
        email: 'other@example.test',
        password,
        invite: new URL(invite.url).hash.slice(8),
      }),
    }),
  );

  const iosReg = await req('/api/v1/devices', {
    cookie: ownerCookie,
    json: {
      token: hexToken(1),
      voipToken: hexToken(2),
      platform: 'ios',
      environment: 'production',
      bundleId: topic,
      appBuild: '2026120801',
    },
  });
  assert.equal(iosReg.status, 201);
  const macBad = await req('/api/v1/devices', {
    cookie: ownerCookie,
    json: {
      token: hexToken(3),
      voipToken: hexToken(4),
      platform: 'macos',
      environment: 'production',
      bundleId: topic,
      appBuild: '2026120801',
    },
  });
  assert.equal(macBad.status, 400);

  const createdBot = await runtime.createBot({ name: 'PA', instructions: 'Personal assistant' });
  const botId = createdBot.id;
  const accOn = await req('/api/v1/account/calls', {
    cookie: ownerCookie,
    json: { operationId: '11111111-1111-4111-8111-111111111111', on: true },
  });
  assert.equal(accOn.status, 200);
  assert.equal(accOn.body.data.on, true);

  const botOn = await req(`/api/v1/bots/${botId}/calls`, {
    cookie: ownerCookie,
    json: { operationId: '22222222-2222-4222-8222-222222222222', onNeedsYou: true },
  });
  assert.equal(botOn.status, 200);
  assert.equal(botOn.body.data.onNeedsYou, true);

  const state = await req('/api/v1/state', { cookie: ownerCookie });
  assert.equal(state.body.data.settings.callsOn, true);
  assert.equal(
    state.body.data.bots.find((b: { id: string }) => b.id === botId).callOnNeedsYou,
    true,
  );

  const started = await req('/api/v1/calls/start', {
    cookie: ownerCookie,
    json: { botId },
  });
  assert.equal(started.status, 201);
  const callId = started.body.data.call.id;
  assert.equal(started.body.data.call.trigger, 'user_call');
  assert.equal(started.body.data.call.status, 'answered');

  const conflict = await req('/api/v1/calls/start', {
    cookie: ownerCookie,
    json: { botId },
  });
  assert.equal(conflict.status, 409);

  const foreignRead = await req(`/api/v1/calls/${callId}`, { cookie: otherCookie });
  assert.equal(foreignRead.status, 404);

  const ended = await req(`/api/v1/calls/${callId}/end`, {
    cookie: ownerCookie,
    json: { reason: 'completed' },
  });
  assert.equal(ended.status, 200);
  assert.equal(ended.body.data.call.status, 'ended');
});

test('a pending card only pushes, even with a call preference, an armed request and a short expiry', async (t) => {
  const w = setupCallsWorld(t);
  w.registerIphone(1);
  w.calls.setAccountCalls('owner', true);
  w.calls.setBotCalls('owner', 'pa', true);
  w.calls.armRequestCall({
    account: 'owner',
    botId: 'pa',
    botName: 'PA',
    chatId: 'chat-1',
    when: 'needs_you',
    target: 'root',
  });
  const push = new Push({
    db: w.db,
    bus: w.bus,
    apns: w.apns,
    calls: w.calls,
    attention: { pending: () => [] },
    store: fake<PushOptions['store']>({
      chat: () => ({ botId: 'pa' }),
      bots: () => [{ id: 'pa', name: 'PA' }],
    }),
  });
  const items: AttentionItem[] = [
    {
      kind: 'input',
      target: 'approval-test',
      chatId: 'chat-1',
      priority: 'urgent',
      expiresAt: Date.now() + 30000,
      body: 'Approve a file lookup?',
    },
  ];
  await push.announce('chat-1', items, items);
  assert.deepEqual(
    w.sent.map((item) => item.headers['apns-push-type']),
    ['alert'],
  );
  assert.ok(w.calls.queuedRequestCall('owner', 'request_needs_you', 'root'));
});

test('call transcripts are stored on call rows and pruned after 30-day retention', (t) => {
  const w = setupCallsWorld(t);
  const started = w.calls.startUserCall({
    account: 'owner',
    botId: 'pa',
    botName: 'PA',
    chatId: 'chat-1',
    deviceId: 'dev-1',
  });
  assert.ok('call' in started && started.call);
  w.calls.end('owner', started.call.id, 'completed');
  w.calls.saveTranscript({
    account: 'owner',
    callId: started.call.id,
    botId: 'pa',
    botName: 'PA',
    chatId: 'chat-1',
    engine: 'fish-realtime',
    startedAt: 1_000,
    endedAt: 61_000,
    turns: [
      { role: 'user', text: 'Hi PA', at: 2_000 },
      { role: 'assistant', text: 'Hi BK', at: 4_000 },
    ],
  });
  const stored = w.db
    .prepare('SELECT transcriptJson, engine FROM calls WHERE id=?')
    .get(started.call.id) as { transcriptJson: string; engine: string };
  assert.equal(stored.engine, 'fish-realtime');
  assert.deepEqual(JSON.parse(stored.transcriptJson), [
    { role: 'user', text: 'Hi PA', at: 2_000 },
    { role: 'assistant', text: 'Hi BK', at: 4_000 },
  ]);

  w.advance(31 * 24 * 60 * 60_000);
  w.calls.saveTranscript({
    account: 'owner',
    botId: 'pa',
    botName: 'PA',
    chatId: 'chat-1',
    engine: 'fish-realtime',
    startedAt: Date.now() + 31 * 24 * 60 * 60_000 - 10_000,
    turns: [{ role: 'user', text: 'New call', at: 1 }],
  });
  const expired = w.db.prepare('SELECT id FROM calls WHERE id=?').get(started.call.id);
  assert.equal(expired, undefined);
});

test('scheduled call reasons keep full briefing text beyond 240 chars up to CALL_REASON_MAX', async (t) => {
  const w = setupCallsWorld(t);
  w.calls.setAccountCalls('owner', true);
  w.registerIphone(9);
  const longBrief = [
    'Midday briefing for Monday.',
    `Item 1: ${'details '.repeat(35)}deadline 19:00.`,
    'Item 2: Monthly invoice needs receipts before tomorrow.',
    'Item 3: Partner requested a 08:00 video call tomorrow.',
  ].join('\n');
  assert.ok(longBrief.length > 350);
  const res = await w.calls.ringCall({
    account: 'owner',
    botId: 'assistant',
    botName: 'Assistant',
    chatId: 'chat-brief',
    trigger: 'schedule',
    target: 'sched-long-brief',
    reason: longBrief,
  });
  assert.equal(res.ringed, true);
  assert.equal(res.call?.reason, longBrief);
  assert.match(res.call?.reason ?? '', /Item 3: Partner requested a 08:00 video call tomorrow\./);
  w.calls.end('owner', res.call!.id, 'completed');

  const overTwoThousand = [
    'Midday briefing.',
    `Section A: ${'detail '.repeat(300)}end of section A.`,
    'Final bullet: one question still sitting with you.',
  ].join('\n');
  assert.ok(overTwoThousand.length > 2_000 && overTwoThousand.length < 4_000);
  const res2 = await w.calls.ringCall({
    account: 'owner',
    botId: 'assistant',
    botName: 'Assistant',
    chatId: 'chat-brief-2',
    trigger: 'schedule',
    target: 'sched-long-brief-2',
    reason: overTwoThousand,
  });
  assert.equal(res2.ringed, true);
  assert.equal(res2.call?.reason, overTwoThousand);
  w.calls.end('owner', res2.call!.id, 'completed');

  const hugeBrief = `${'alpha '.repeat(700)}trailingword`;
  assert.ok(hugeBrief.length > 4_000);
  const res3 = await w.calls.ringCall({
    account: 'owner',
    botId: 'assistant',
    botName: 'Assistant',
    chatId: 'chat-brief-3',
    trigger: 'schedule',
    target: 'sched-long-brief-3',
    reason: hugeBrief,
  });
  assert.equal(res3.ringed, true);
  assert.ok((res3.call?.reason?.length ?? 0) <= 4_000);
  assert.equal(res3.call?.reason?.endsWith('alpha'), true);
});
