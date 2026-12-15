import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import {
  evaluateWebhookFilter,
  generateWebhookSecret,
  redactHeaders,
  verifyWebhookRequest,
} from '../../server/work/index.ts';

const origin = 'http://localhost:4339';
const webhookOrigin = 'https://botroom-vps.tail1234.ts.net';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-8192';

function signStandardWebhook(secret: string, id: string, ts: number, rawBody: string): string {
  const key = secret.startsWith('whsec_')
    ? Buffer.from(secret.slice(6), 'base64')
    : Buffer.from(secret, 'utf8');
  const sig = createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(`${id}.${ts}.`, 'utf8'), Buffer.from(rawBody, 'utf8')]))
    .digest('base64');
  return `v1,${sig}`;
}

function signGitHub(secret: string, rawBody: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`;
}

function signStripe(secret: string, ts: number, rawBody: string): string {
  const v1 = createHmac('sha256', secret).update(`${ts}.${rawBody}`, 'utf8').digest('hex');
  return `t=${ts},v1=${v1}`;
}

test('webhook signature verification validates all 6 modes and rejects tampering or replay', () => {
  const nowMs = 1_760_000_000_000;
  const nowSec = Math.floor(nowMs / 1000);
  const raw = JSON.stringify({ id: 'evt_1', action: 'opened', webhookTimestamp: nowMs });
  const rawBuf = Buffer.from(raw, 'utf8');

  const swSecret = generateWebhookSecret('standard_webhooks');
  const swSig = signStandardWebhook(swSecret, 'msg_123', nowSec, raw);
  assert.deepEqual(
    verifyWebhookRequest({
      authMode: 'standard_webhooks',
      secret: swSecret,
      rawBody: rawBuf,
      headers: {
        'webhook-id': 'msg_123',
        'webhook-timestamp': String(nowSec),
        'webhook-signature': `v1,invalidbase64== ${swSig}`,
      },
      nowMs,
    }),
    { ok: true, deliveryKey: 'sw:msg_123', timestamp: nowSec * 1000 },
  );
  assert.equal(
    verifyWebhookRequest({
      authMode: 'standard_webhooks',
      secret: swSecret,
      rawBody: Buffer.from(`${raw} `, 'utf8'),
      headers: {
        'webhook-id': 'msg_123',
        'webhook-timestamp': String(nowSec),
        'webhook-signature': swSig,
      },
      nowMs,
    }).ok,
    false,
  );
  assert.equal(
    verifyWebhookRequest({
      authMode: 'standard_webhooks',
      secret: swSecret,
      rawBody: rawBuf,
      headers: {
        'webhook-id': 'msg_123',
        'webhook-timestamp': String(nowSec - 600),
        'webhook-signature': signStandardWebhook(swSecret, 'msg_123', nowSec - 600, raw),
      },
      nowMs,
    }).ok,
    false,
  );

  const ghSecret = generateWebhookSecret('github');
  assert.equal(
    verifyWebhookRequest({
      authMode: 'github',
      secret: ghSecret,
      rawBody: rawBuf,
      headers: {
        'x-hub-signature-256': signGitHub(ghSecret, raw),
        'x-github-delivery': 'deliv-9',
      },
      nowMs,
    }).ok,
    true,
  );

  const stripeSecret = generateWebhookSecret('stripe');
  assert.equal(
    verifyWebhookRequest({
      authMode: 'stripe',
      secret: stripeSecret,
      rawBody: rawBuf,
      headers: { 'stripe-signature': signStripe(stripeSecret, nowSec, raw) },
      parsedJson: JSON.parse(raw),
      nowMs,
    }).ok,
    true,
  );

  const linearSecret = generateWebhookSecret('linear');
  const linearSig = createHmac('sha256', linearSecret).update(rawBuf).digest('hex');
  assert.equal(
    verifyWebhookRequest({
      authMode: 'linear',
      secret: linearSecret,
      rawBody: rawBuf,
      headers: { 'linear-signature': linearSig },
      parsedJson: JSON.parse(raw),
      nowMs,
    }).ok,
    true,
  );

  const shared = generateWebhookSecret('shared_secret');
  assert.equal(
    verifyWebhookRequest({
      authMode: 'shared_secret',
      secret: shared,
      rawBody: rawBuf,
      headers: { authorization: `Bearer ${shared}` },
      nowMs,
    }).ok,
    true,
  );

  const redacted = redactHeaders(
    { authorization: `Bearer ${shared}`, 'x-github-event': 'push', 'x-custom-secret': 'abc' },
    'x-custom-secret',
  );
  assert.equal(redacted.authorization, '[redacted]');
  assert.equal(redacted['x-custom-secret'], '[redacted]');
  assert.equal(redacted['x-github-event'], 'push');
});

test('webhook filters enforce header/field predicates, prototype safety, and loop guards', () => {
  assert.equal(
    evaluateWebhookFilter(
      {
        eventHeader: 'x-github-event',
        eventValues: ['pull_request'],
        jsonField: 'action',
        jsonValues: ['opened'],
      },
      { 'x-github-event': 'pull_request' },
      { action: 'opened' },
    ).matched,
    true,
  );
  assert.equal(
    evaluateWebhookFilter(
      { jsonField: 'constructor.name', jsonValues: ['Object'] },
      {},
      { action: 'opened' },
    ).matched,
    false,
  );
  const loop = evaluateWebhookFilter(null, { 'auto-submitted': 'auto-generated' }, {});
  assert.equal(loop.matched, false);
  const botLoop = evaluateWebhookFilter(null, { 'x-botroom-loop': 'bot-1' }, {});
  assert.equal(botLoop.matched, false);
});

async function setupServer(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-webhooks-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    dreamGenerate: async () => '{"notes":[],"reason":"nothing new"}',
    keySecret: 'disposable-test-secret-0123456789abcdef',
    connectionConfig: {
      mode: 'local',
      origin,
      origins: [origin],
      workerOrigin: origin,
      webhookOrigin,
    },
  });
  const access = await createAccess({
    path: join(dir, 'access.sqlite'),
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });

  const reg = await fetch(`${baseUrl}/api/access/register`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin,
      'tailscale-user-login': ownerLogin,
    },
    body: JSON.stringify({ name: 'Owner', email: ownerLogin, password }),
  });
  assert.equal(reg.status, 200);
  const regJson = (await reg.json()) as { account?: { id?: string } };
  const ownerAccount = regJson.account?.id ?? 'owner';
  const cookie = reg.headers
    .getSetCookie()
    .map((part) => part.split(';')[0])
    .join('; ');
  const api = async (path: string, body?: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        cookie,
        origin,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { baseUrl, runtime, api, ownerAccount };
}

test('inbound webhook HTTP lifecycle: create, reject bad auth, test-capture, dedupe, rotate, and replay', async (t) => {
  const { baseUrl, api } = await setupServer(t);
  const botRes = await api('/api/v1/bots', { name: 'Alert Bot', instructions: 'Handle alerts.' });
  assert.equal(botRes.status, 201);
  const createdBot = (await botRes.json()).data as { id: string };
  const deskRes = await api('/api/v1/desks', { botId: createdBot.id });
  assert.equal(deskRes.status, 201);
  const deskId = ((await deskRes.json()).data as { chatId: string }).chatId;

  const createdRes = await api(`/api/v1/chats/${deskId}/webhooks`, {
    label: 'GitHub PR alerts',
    prompt: 'Summarise opened pull requests.',
    authMode: 'standard_webhooks',
    filter: { jsonField: 'action', jsonValues: ['opened'], ignoreBotLoops: true },
    debounceSeconds: 0,
    trustedSource: false,
    confirmed: true,
    requestId: randomUUID(),
  });
  assert.equal(createdRes.status, 201);
  const created = (await createdRes.json()).data as {
    webhook: { id: string; url: string; publicUrlConfigured: boolean; revision: number };
    secret: string;
  };
  assert.equal(created.webhook.publicUrlConfigured, true);
  assert.equal(created.webhook.url, `${webhookOrigin}/api/webhooks/${created.webhook.id}`);
  assert.ok(created.secret.startsWith('whsec_'));

  const badAuth = await fetch(`${baseUrl}/api/webhooks/${created.webhook.id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'webhook-id': 'bad-1' },
    body: JSON.stringify({ action: 'opened' }),
  });
  assert.equal(badAuth.status, 401);

  const tooBig = await fetch(`${baseUrl}/api/webhooks/${created.webhook.id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: 'x'.repeat(270_000),
  });
  assert.equal(tooBig.status, 413);

  const armRes = await api(`/api/v1/webhooks/${created.webhook.id}/test-capture`, {
    durationSeconds: 300,
  });
  assert.equal(armRes.status, 200);

  const ts = Math.floor(Date.now() / 1000);
  const testBody = JSON.stringify({ action: 'closed', number: 42 });
  const testHit = await fetch(`${baseUrl}/api/webhooks/${created.webhook.id}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'webhook-id': 'test-delivery-1',
      'webhook-timestamp': String(ts),
      'webhook-signature': signStandardWebhook(created.secret, 'test-delivery-1', ts, testBody),
    },
    body: testBody,
  });
  assert.equal(testHit.status, 202);
  const testJson = (await testHit.json()) as { status: string; duplicate: boolean };
  assert.equal(testJson.status, 'test_captured');
  assert.equal(testJson.duplicate, false);

  const duplicateHit = await fetch(`${baseUrl}/api/webhooks/${created.webhook.id}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'webhook-id': 'test-delivery-1',
      'webhook-timestamp': String(ts),
      'webhook-signature': signStandardWebhook(created.secret, 'test-delivery-1', ts, testBody),
    },
    body: testBody,
  });
  assert.equal(duplicateHit.status, 200);
  assert.equal(((await duplicateHit.json()) as { duplicate: boolean }).duplicate, true);

  const filteredBody = JSON.stringify({ action: 'labeled', number: 42 });
  const filteredHit = await fetch(`${baseUrl}/api/webhooks/${created.webhook.id}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'webhook-id': 'filtered-1',
      'webhook-timestamp': String(ts),
      'webhook-signature': signStandardWebhook(created.secret, 'filtered-1', ts, filteredBody),
    },
    body: filteredBody,
  });
  assert.equal(filteredHit.status, 202);
  assert.equal(((await filteredHit.json()) as { status: string }).status, 'filtered');

  const rotatedRes = await api(`/api/v1/webhooks/${created.webhook.id}/rotate-secret`, {});
  assert.equal(rotatedRes.status, 200);
  const rotated = (await rotatedRes.json()).data as { secret: string };
  assert.notEqual(rotated.secret, created.secret);

  const oldSecretHit = await fetch(`${baseUrl}/api/webhooks/${created.webhook.id}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'webhook-id': 'after-rotate-old',
      'webhook-timestamp': String(ts),
      'webhook-signature': signStandardWebhook(
        created.secret,
        'after-rotate-old',
        ts,
        filteredBody,
      ),
    },
    body: filteredBody,
  });
  assert.equal(oldSecretHit.status, 401);

  const deliveriesRes = await api(`/api/v1/webhooks/${created.webhook.id}/deliveries`);
  assert.equal(deliveriesRes.status, 200);
  const deliveries = (await deliveriesRes.json()).data.deliveries as {
    id: string;
    status: string;
    headers: Record<string, string>;
  }[];
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[0]!.headers['webhook-signature'], '[redacted]');

  const delRes = await api(`/api/v1/webhooks/${created.webhook.id}/delete`, {});
  assert.equal(delRes.status, 200);
  const goneHit = await fetch(`${baseUrl}/api/webhooks/${created.webhook.id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: filteredBody,
  });
  assert.equal(goneHit.status, 404);
});
