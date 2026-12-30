import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type JsonObject,
} from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import {
  normalizeE164,
  refusalForOutboundNumber,
  type OutboundPhoneClient,
} from '../../server/voice/index.ts';

test('outbound phone safety rules validate E.164 and block emergency, short codes, and premium numbers', () => {
  assert.equal(normalizeE164('+44 20 7946 0958'), '+442079460958');
  assert.equal(normalizeE164('+1 (415) 555-1234'), '+14155551234');
  assert.equal(refusalForOutboundNumber('+442079460958'), null);
  assert.equal(refusalForOutboundNumber('+14155551234'), null);

  for (const blocked of [
    '999',
    '112',
    '911',
    '111',
    '+44999',
    '+1911',
    '+449012345678',
    '+19005551234',
    'not-a-phone',
  ]) {
    assert.ok(refusalForOutboundNumber(blocked), `expected refusal for ${blocked}`);
  }
});

test('outbound phone lifecycle: encrypted key, settings, approval card gate, call placement, webhook completion, and account isolation', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-outbound-phone-'));
  const origin = 'http://localhost:4341';
  const password = 'only-a-test-password-7751';
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    keySecret: 'disposable-test-secret-0123456789abcdef',
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });

  const placedCalls: { agentId: string; toNumber: string; systemPrompt: string }[] = [];
  const fakeClient: OutboundPhoneClient = {
    async signUp(email) {
      return {
        verificationId: 'ver_test_1',
        email,
        expiresAt: '2026-12-10T00:00:00Z',
        message: 'OTP sent.',
      };
    },
    async verify() {
      return {
        accountId: 'acct_1',
        agentId: 'agt_starter',
        numberId: 'num_1',
        phoneNumber: '+14155550101',
        apiKey: 'sk_live_agentphone_verified_key_12345',
      };
    },
    async inspectAccount() {
      return { agentId: 'agt_starter', phoneNumber: '+14155550101' };
    },
    async syncTransferNumber() {},
    async placeCall(_apiKey, input) {
      placedCalls.push({
        agentId: input.agentId,
        toNumber: input.toNumber,
        systemPrompt: input.systemPrompt,
      });
      return {
        providerCallId: 'ap_call_123',
        fromNumber: '+14155550101',
        status: 'in_progress',
        durationSec: 0,
        transcript: [],
        error: null,
      };
    },
    async getCall() {
      return {
        providerCallId: 'ap_call_123',
        fromNumber: '+14155550101',
        status: 'completed',
        durationSec: 47,
        transcript: [
          {
            speaker: 'assistant',
            text: 'Hi, calling to book a table for 2 at 7pm.',
            timestamp: null,
          },
          { speaker: 'callee', text: 'Confirmed for 7pm under BK.', timestamp: null },
        ],
        error: null,
      };
    },
  };
  runtime.outboundPhone.client = fakeClient;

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
  const req = async (
    path: string,
    { json, cookie = ownerCookie }: { json?: unknown; cookie?: string } = {},
  ) => {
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

  const signUpRes = await req('/api/v1/phone/agentphone/signup', {
    json: { email: 'owner@example.test' },
  });
  assert.equal(signUpRes.status, 200);
  assert.equal(
    (signUpRes.body as { data: { verificationId: string } }).data.verificationId,
    'ver_test_1',
  );

  const verifyRes = await req('/api/v1/phone/agentphone/verify', {
    json: { verificationId: 'ver_test_1', otpCode: '123456' },
  });
  assert.equal(verifyRes.status, 200);
  const verified = (
    verifyRes.body as {
      data: { connected: boolean; keyLast4: string; phoneNumber: string };
    }
  ).data;
  assert.equal(verified.connected, true);
  assert.equal(verified.keyLast4, '2345');
  assert.equal(verified.phoneNumber, '+14155550101');

  const updateRes = await req('/api/v1/phone/settings', {
    json: { transferNumber: '+447700900123' },
  });
  assert.equal(updateRes.status, 200);
  assert.equal(
    (updateRes.body as { data: { transferNumber: string } }).data.transferNumber,
    '+447700900123',
  );

  const bot = runtime.createBot({ name: 'PA', instructions: 'Personal assistant' });
  const chat = await runtime.createChat(bot.id, 'Dinner');
  const run = runtime.store.beginRun(chat.id, 'run-call-1')!;

  const blockedDecision = runtime.policy.decideToolCall({
    name: 'phone_call_outbound',
    args: { toNumber: '999', calleeName: 'Emergency', goal: 'Test' },
    chatId: chat.id,
    botId: bot.id,
    account: 'owner',
    principals: ['owner'],
    rootRunId: run.id,
    requestKey: 'req-1',
    deadline: Date.now() + 60_000,
  });
  assert.equal(blockedDecision?.decision, 'deny');

  const askDecision = runtime.policy.decideToolCall({
    name: 'phone_call_outbound',
    args: {
      toNumber: '+442079460958',
      calleeName: 'Dishoom',
      goal: 'Book a table for 2 at 7pm',
      canCommit: true,
    },
    chatId: chat.id,
    botId: bot.id,
    account: 'owner',
    principals: ['owner'],
    rootRunId: run.id,
    requestKey: 'req-2',
    deadline: Date.now() + 60_000,
  });
  assert.equal(askDecision?.decision, 'ask');
  assert.ok(askDecision && 'cardId' in askDecision && askDecision.cardId);

  const call = await runtime.outboundPhone.placeCall({
    account: 'owner',
    botId: bot.id,
    botName: bot.name,
    chatId: chat.id,
    toNumber: '+442079460958',
    calleeName: 'Dishoom',
    goal: 'Book a table for 2 at 7pm',
    canCommit: true,
  });
  assert.equal(call.status, 'in_progress');
  assert.equal(placedCalls.length, 1);
  assert.match(placedCalls[0]!.systemPrompt, /Dishoom/);

  const finishedCalls: string[] = [];
  runtime.outboundPhone.onCallFinished = (_account, finished) => {
    finishedCalls.push(finished.id);
  };

  const webhookRes = await fetch(url + '/api/phone/webhooks/agentphone', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      event: 'agent.call_ended',
      data: {
        callId: 'ap_call_123',
        status: 'completed',
        durationSeconds: 47,
        transcripts: [
          { speaker: 'assistant', text: 'Hi, calling to book a table for 2 at 7pm.' },
          { speaker: 'callee', text: 'Confirmed for 7pm under BK.' },
        ],
      },
    }),
  });
  assert.equal(webhookRes.status, 200);
  assert.deepEqual(finishedCalls, [call.id]);

  const listRes = await req('/api/v1/phone/calls');
  assert.equal(listRes.status, 200);
  const calls = (
    listRes.body as {
      data: { calls: { id: string; status: string; durationSec: number; transcript: unknown[] }[] };
    }
  ).data.calls;
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.status, 'completed');
  assert.equal(calls[0]?.durationSec, 47);
  assert.equal(calls[0]?.transcript.length, 2);

  const removeRes = await req('/api/v1/phone/key/delete', { json: {} });
  assert.equal(removeRes.status, 200);
  assert.equal((removeRes.body as { data: { connected: boolean } }).data.connected, false);
});

function scriptedModels(plans: Map<string, [string, JsonObject][]>) {
  const m = createModels() as ReturnType<typeof createModels> & { results: string[] };
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    const next = ([...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [])[
      results.length
    ];
    if (results.length) m.results.push(JSON.stringify(results.at(-1)!.content));
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
        : [{ type: 'text', text: 'Done.' }],
      stopReason: next ? 'toolUse' : 'stop',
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
  m.results = [];
  return m;
}

test('through the runtime tool wrapper: phone_call_outbound shows an approval card, places once after approval, and honors explicit deny rules', async (t) => {
  const callArgs: JsonObject = {
    toNumber: '+447700900456',
    calleeName: 'BK',
    goal: 'Quick test call to say hello',
    canCommit: false,
  };
  const plans = new Map<string, [string, JsonObject][]>([
    ['call my mobile', [['phone_call_outbound', callArgs]]],
    ['Permission decision', [['phone_call_outbound', callArgs]]],
    ['call blocked', [['phone_call_outbound', callArgs]]],
  ]);
  const scripted = scriptedModels(plans);
  const dir = await mkdtemp(join(tmpdir(), 'botroom-outbound-wrapper-'));
  const runtime = await createRuntime(dir, {
    keySecret: 'disposable-test-secret-0123456789abcdef',
    models: scripted,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  const placed: { toNumber: string; systemPrompt: string }[] = [];
  runtime.outboundPhone.client = {
    async signUp() {
      throw new Error('unused');
    },
    async verify() {
      throw new Error('unused');
    },
    async inspectAccount() {
      return { agentId: 'agt_1', phoneNumber: '+442079460103' };
    },
    async syncTransferNumber() {},
    async placeCall(_apiKey, input) {
      placed.push({ toNumber: input.toNumber, systemPrompt: input.systemPrompt });
      return {
        providerCallId: 'call_wrap_1',
        fromNumber: '+442079460103',
        status: 'in_progress',
        durationSec: 0,
        transcript: [],
        error: null,
      };
    },
    async getCall() {
      throw new Error('unused');
    },
  };
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });

  await runtime.outboundPhone.setApiKey('owner', 'agentphone', 'sk_live_wrapper_test_key_9999');
  await runtime.outboundPhone.updateSettings('owner', { transferNumber: '+447700900456' });
  const bot = runtime.createBot({ name: 'PA', instructions: 'Personal assistant' });
  const chat = await runtime.createChat(bot.id, 'Phone test');

  const first = await runtime.submit(chat.id, 'call my mobile', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await first.wait(ctx);

  assert.equal(placed.length, 0, 'no call placed before owner approves');
  assert.match(scripted.results[0]!, /needs_owner_approval/);
  assert.doesNotMatch(scripted.results[0]!, /Default Ask/);
  const [card] = runtime.policy.cards(chat.id).filter((row) => row.status === 'pending');
  assert.ok(card, 'pending approval card created');
  assert.equal(card.payload.tool, 'phone_call_outbound');
  assert.equal(card.payload.review?.title, 'Call BK');
  const halfAnHourOn = Date.now() + 29 * 60_000;
  for (let i = 0; i < 100 && runtime.policy.card(card.id)!.deadline < halfAnHourOn; i++)
    await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(
    runtime.policy.card(card.id)!.deadline >= halfAnHourOn,
    'the card stays open for thirty minutes after the bot finishes',
  );

  runtime.policy.decideCard(
    { id: card.id, fingerprint: card.fingerprint, decision: 'allow' },
    'owner',
  );

  const deadline = Date.now() + 5_000;
  while (placed.length === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(placed.length, 1, 'approved card automatically resumed and placed the call');
  assert.equal(placed[0]!.toNumber, '+447700900456');
  assert.equal(runtime.policy.card(card.id)?.status, 'applied', 'one-shot approval was spent');

  runtime.policy.save(
    {
      rule: {
        scope: 'bot',
        botId: bot.id,
        action: 'connector_write',
        resource: 'phone_call_outbound',
        decision: 'deny',
      },
      expectedRevision: runtime.policy.revision,
    },
    false,
  );
  scripted.results.length = 0;
  const deniedChat = await runtime.createChat(bot.id, 'Denied phone test');
  const denied = await runtime.submit(deniedChat.id, 'call blocked', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await denied.wait(ctx);
  assert.equal(placed.length, 1, 'explicit deny rule still blocks call');
  assert.equal(runtime.policy.cards(deniedChat.id).length, 0, 'explicit deny creates no card');
  assert.match(scripted.results[0]!, /Policy denied/);
});
