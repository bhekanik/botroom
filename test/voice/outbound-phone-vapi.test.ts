import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import type { OutboundVapiClient } from '../../server/voice/index.ts';

test('Vapi outbound calling: UK +44 BYOC numbers, live listen WS proxy, mid-call whisper, instant takeover, and secret-checked webhook', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-outbound-vapi-'));
  const origin = 'http://localhost:4342';
  const password = 'only-a-test-password-8821';
  const models = createModels();
  models.setProvider(openaiProvider());

  const upstreamWss = new WebSocketServer({ noServer: true });
  const upstreamHttp = createServer();
  upstreamHttp.on('upgrade', (req, socket, head) => {
    upstreamWss.handleUpgrade(req, socket, head, (ws) => {
      ws.send(
        JSON.stringify({ type: 'start', sampleRate: 16000, channels: 2, encoding: 'linear16' }),
      );
      ws.send(Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]));
    });
  });
  upstreamHttp.listen(0, '127.0.0.1');
  await once(upstreamHttp, 'listening');
  const upstreamPort = (upstreamHttp.address() as AddressInfo).port;
  const listenUrl = `ws://127.0.0.1:${upstreamPort}/vapi-listen`;

  const runtime = await createRuntime(dir, {
    keySecret: 'disposable-test-secret-0123456789abcdef',
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });

  const controlCommands: Array<{
    controlUrl: string;
    action: string;
    message?: string;
    transferNumber?: string;
  }> = [];
  let capturedWebhookSecret: string | null = null;

  const mockVapi: OutboundVapiClient = {
    async listPhoneNumbers() {
      return [
        { id: 'pn_uk_44', number: '+442079460111', label: 'UK Twilio BYOC', provider: 'twilio' },
        { id: 'pn_us_01', number: '+14155550199', label: 'US Backup', provider: 'vapi' },
      ];
    },
    async placeCall(_apiKey, input) {
      capturedWebhookSecret = input.webhookSecret ?? null;
      return {
        providerCallId: 'vapi_call_777',
        fromNumber: '+442079460111',
        status: 'in_progress',
        durationSec: 0,
        transcript: [],
        error: null,
        listenUrl,
        controlUrl: 'https://api.vapi.ai/call/vapi_call_777/control',
      };
    },
    async getCall() {
      return {
        providerCallId: 'vapi_call_777',
        fromNumber: '+442079460111',
        status: 'in_progress',
        durationSec: 12,
        transcript: [{ speaker: 'assistant', text: 'Hello, calling for BK.', timestamp: null }],
        error: null,
        listenUrl,
        controlUrl: 'https://api.vapi.ai/call/vapi_call_777/control',
      };
    },
    async controlCall(controlUrl, input) {
      controlCommands.push({ controlUrl, ...input });
    },
  };
  runtime.outboundPhone.vapi = mockVapi;

  const access = await createAccess({
    path: join(dir, 'access.sqlite'),
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin: 'owner@example.test',
  });
  const server = createHttpServer(runtime, { publicOrigin: origin, access });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}`;

  t.after(async () => {
    upstreamWss.close();
    upstreamHttp.closeAllConnections();
    await new Promise((resolve) => upstreamHttp.close(resolve));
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
  const cookie = cookiesOf(
    await fetch(url + '/api/access/register', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin,
        'tailscale-user-login': 'owner@example.test',
      },
      body: JSON.stringify({ name: 'Owner', password }),
    }),
  );

  const req = async (path: string, { method, json }: { method?: string; json?: unknown } = {}) => {
    const res = await fetch(url + path, {
      method: method ?? (json === undefined ? 'GET' : 'POST'),
      headers: {
        cookie,
        ...(json !== undefined ? { 'content-type': 'application/json', origin } : {}),
      },
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  const setKey = await req('/api/v1/phone/key', {
    json: { provider: 'vapi', apiKey: 'vapi_private_key_test_123456' },
  });
  assert.equal(setKey.status, 200);
  const cfg = setKey.body.data as {
    provider: string;
    connected: boolean;
    phoneNumber: string;
    phoneNumberId: string;
    capabilities: {
      liveListen: boolean;
      liveTakeover: boolean;
      liveSteer: boolean;
      ukCallerId: boolean;
    };
  };
  assert.equal(cfg.provider, 'vapi');
  assert.equal(cfg.connected, true);
  assert.equal(cfg.phoneNumber, '+442079460111');
  assert.equal(cfg.phoneNumberId, 'pn_uk_44');
  assert.equal(cfg.capabilities.liveListen, true);
  assert.equal(cfg.capabilities.liveTakeover, true);
  assert.equal(cfg.capabilities.liveSteer, true);
  assert.equal(cfg.capabilities.ukCallerId, true);

  const numbersRes = await req('/api/v1/phone/numbers');
  assert.equal(numbersRes.status, 200);
  const numbers = (numbersRes.body.data as { numbers: Array<{ id: string; number: string }> })
    .numbers;
  assert.equal(numbers.length, 2);
  assert.equal(numbers[0]?.number, '+442079460111');

  await req('/api/v1/phone/settings', {
    json: { transferNumber: '+447700900999', voiceId: 'openai:shimmer' },
  });

  const bot = runtime.createBot({ name: 'PA', instructions: 'Personal assistant' });
  const chat = await runtime.createChat(bot.id, 'Hoppers');
  const call = await runtime.outboundPhone.placeCall({
    account: 'owner',
    botId: bot.id,
    botName: bot.name,
    chatId: chat.id,
    toNumber: '+442079460958',
    calleeName: 'Hoppers Soho',
    goal: 'Book a table for 2 at 7:30pm',
    canCommit: true,
  });
  assert.equal(call.listenReady, true);
  assert.equal(call.takeoverReady, true);
  assert.equal(call.steerReady, true);
  assert.ok(capturedWebhookSecret);

  const unauthStatus = await new Promise<number>((resolve, reject) => {
    const unauthWs = new WebSocket(`${wsBase}/api/v1/phone/calls/${call.id}/listen/ws`);
    unauthWs.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    unauthWs.on('error', reject);
  });
  assert.equal(unauthStatus, 401);

  const received: Array<{ isBinary: boolean; text?: string; byteLength?: number }> = [];
  await new Promise<void>((resolve, reject) => {
    const liveWs = new WebSocket(`${wsBase}/api/v1/phone/calls/${call.id}/listen/ws`, {
      headers: { cookie, origin },
    });
    liveWs.on('message', (data, isBinary) => {
      if (isBinary) {
        received.push({ isBinary: true, byteLength: (data as Buffer).byteLength });
      } else {
        received.push({ isBinary: false, text: String(data) });
      }
      if (received.length >= 2) {
        liveWs.close();
        resolve();
      }
    });
    liveWs.on('error', reject);
  });
  assert.equal(received[0]?.isBinary, false);
  assert.match(received[0]?.text ?? '', /"sampleRate":16000/);
  assert.equal(received[1]?.isBinary, true);
  assert.equal(received[1]?.byteLength, 8);

  const steerRes = await req(`/api/v1/phone/calls/${call.id}/control`, {
    json: { action: 'steer', message: 'Offer 8pm if 7:30pm is full' },
  });
  assert.equal(steerRes.status, 200);
  assert.equal(controlCommands[0]?.action, 'steer');
  assert.equal(controlCommands[0]?.message, 'Offer 8pm if 7:30pm is full');

  const transferRes = await req(`/api/v1/phone/calls/${call.id}/control`, {
    json: { action: 'transfer' },
  });
  assert.equal(transferRes.status, 200);
  assert.equal(controlCommands[1]?.action, 'transfer');
  assert.equal(controlCommands[1]?.transferNumber, '+447700900999');

  const badWebhook = await fetch(url + '/api/phone/webhooks/vapi', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vapi-secret': 'wrong-secret' },
    body: JSON.stringify({
      message: { type: 'end-of-call-report', call: { id: 'vapi_call_777', status: 'ended' } },
    }),
  });
  assert.equal(badWebhook.status, 202);

  const finished: string[] = [];
  runtime.outboundPhone.onCallFinished = (_acct, done) => finished.push(done.id);

  const goodWebhook = await fetch(url + '/api/phone/webhooks/vapi', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vapi-secret': capturedWebhookSecret! },
    body: JSON.stringify({
      message: {
        type: 'end-of-call-report',
        call: { id: 'vapi_call_777', status: 'ended' },
        durationSeconds: 63,
        artifact: {
          messages: [
            { role: 'assistant', message: 'Hi, calling to book a table for 2 at 7:30pm.' },
            { role: 'user', message: 'All booked for 8pm under BK.' },
          ],
        },
      },
    }),
  });
  assert.equal(goodWebhook.status, 200);
  assert.deepEqual(finished, [call.id]);
});
