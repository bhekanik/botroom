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
import { ComposioClient } from '../../server/connectors/managed/composio.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { FixtureComposio } from '../support/app-connections-fixture.ts';

const origin = 'http://localhost:4341';
const webhookOrigin = 'https://botroom-vps.tail1234.ts.net';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-7741';
const composioWebhookSecret = 'whsec_dGVzdC1jb21wb3Npby13ZWJob29rLXNlY3JldC0xMjM0NTY=';

function signStandardWebhook(secret: string, id: string, ts: number, rawBody: string): string {
  const key = Buffer.from(secret.slice(6), 'base64');
  const sig = createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(`${id}.${ts}.`, 'utf8'), Buffer.from(rawBody, 'utf8')]))
    .digest('base64');
  return `v1,${sig}`;
}

test('Composio Gmail trigger lifecycle: catalog, upsert, signed webhook routing, Gmail loop guard, pause, and delete', async (t: TestContext) => {
  const prevSecret = process.env.BOTROOM_COMPOSIO_WEBHOOK_SECRET;
  process.env.BOTROOM_COMPOSIO_WEBHOOK_SECRET = composioWebhookSecret;
  t.after(() => {
    if (prevSecret === undefined) delete process.env.BOTROOM_COMPOSIO_WEBHOOK_SECRET;
    else process.env.BOTROOM_COMPOSIO_WEBHOOK_SECRET = prevSecret;
  });

  const dir = await mkdtemp(join(tmpdir(), 'botroom-composio-triggers-'));
  const broker = new FixtureComposio();
  const upserts: unknown[] = [];
  const enabledCalls: [string, boolean][] = [];
  const deletedCalls: string[] = [];
  const triggerBroker = Object.assign(broker, {
    async upsertTrigger(input: {
      slug: string;
      connectedAccountId: string;
      userId: string;
      triggerConfig?: Record<string, unknown>;
    }) {
      upserts.push(input);
      return { triggerId: 'trg_gmail_001', status: 'enabled' };
    },
    async setTriggerEnabled(triggerId: string, enabled: boolean) {
      enabledCalls.push([triggerId, enabled]);
    },
    async deleteTrigger(triggerId: string) {
      deletedCalls.push(triggerId);
    },
  });

  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    dreamGenerate: async () => '{"notes":[],"reason":"nothing new"}',
    keySecret: 'disposable-test-secret-0123456789abcdef',
    appConnections: { broker: triggerBroker, key: 'composio-key' },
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
    headers: { 'content-type': 'application/json', origin, 'tailscale-user-login': ownerLogin },
    body: JSON.stringify({ name: 'Owner', email: ownerLogin, password }),
  });
  assert.equal(reg.status, 200);
  const cookie = reg.headers
    .getSetCookie()
    .map((part) => part.split(';')[0])
    .join('; ');
  const api = (path: string, body?: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        cookie,
        origin,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const botRes = await api('/api/v1/bots', { name: 'Mail Bot', instructions: 'Triage emails.' });
  assert.equal(botRes.status, 201);
  const botId = ((await botRes.json()).data as { id: string }).id;
  const deskRes = await api('/api/v1/desks', { botId });
  assert.equal(deskRes.status, 201);
  const chatId = ((await deskRes.json()).data as { chatId: string }).chatId;

  const ownerAccount = runtime.privacy.botOwner(botId);
  const connId = 'conn_gmail_test_1';
  runtime.store.db
    .prepare(
      `INSERT INTO app_connections (
        id, owner, toolkit, remote, identity, label, state, googleAccess, createdAt, updatedAt
      ) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      connId,
      ownerAccount,
      'googlesuper',
      'ca_remote_gmail_1',
      'bk@example.test',
      'Google',
      'ready',
      'gmail_read,gmail_send',
      Date.now(),
      Date.now(),
    );

  const listBefore = await api(`/api/v1/bots/${botId}/webhooks`);
  assert.equal(listBefore.status, 200);
  const listData = (await listBefore.json()).data as {
    composioWebhookUrl: string;
    composioWebhookConfigured: boolean;
    composioCatalog: { slug: string; connectionId: string; identity: string | null }[];
  };
  assert.equal(listData.composioWebhookUrl, `${webhookOrigin}/api/webhooks/composio`);
  assert.equal(listData.composioWebhookConfigured, true);
  assert.ok(
    listData.composioCatalog.some(
      (item) => item.slug === 'GOOGLESUPER_NEW_MESSAGE' && item.connectionId === connId,
    ),
  );

  const createdRes = await api(`/api/v1/chats/${chatId}/app-triggers`, {
    label: 'Important Gmail',
    prompt: 'Check urgent mail.',
    connectionId: connId,
    slug: 'GOOGLESUPER_NEW_MESSAGE',
    config: { query: 'is:unread' },
    confirmed: true,
    requestId: randomUUID(),
  });
  assert.equal(createdRes.status, 201);
  const created = (await createdRes.json()).data as {
    webhook: { id: string; sourceKind: string; composioTriggerId: string; url: string };
  };
  assert.equal(created.webhook.sourceKind, 'composio');
  assert.equal(created.webhook.composioTriggerId, 'trg_gmail_001');
  assert.equal(created.webhook.url, `${webhookOrigin}/api/webhooks/composio`);
  assert.equal(upserts.length, 1);

  const badRes = await fetch(`${baseUrl}/api/webhooks/composio`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'composio.trigger.message' }),
  });
  assert.equal(badRes.status, 401);

  const ts = Math.floor(Date.now() / 1000);
  const ownLoopPayload = JSON.stringify({
    type: 'composio.trigger.message',
    metadata: {
      trigger_id: 'trg_gmail_001',
      trigger_slug: 'GOOGLESUPER_NEW_MESSAGE',
      connected_account_id: 'ca_remote_gmail_1',
    },
    data: {
      id: 'gmail_msg_loop',
      sender: 'bk@example.test',
      labelIds: ['INBOX'],
      subject: 'Self email echo',
    },
  });
  const loopRes = await fetch(`${baseUrl}/api/webhooks/composio`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'webhook-id': 'comp_msg_loop',
      'webhook-timestamp': String(ts),
      'webhook-signature': signStandardWebhook(
        composioWebhookSecret,
        'comp_msg_loop',
        ts,
        ownLoopPayload,
      ),
    },
    body: ownLoopPayload,
  });
  assert.equal(loopRes.status, 202);

  const deliveriesRes = await api(`/api/v1/webhooks/${created.webhook.id}/deliveries`);
  const deliveries = (await deliveriesRes.json()).data.deliveries as {
    status: string;
    matchReason: string | null;
  }[];
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0]!.status, 'filtered');
  assert.equal(deliveries[0]!.matchReason, 'gmail_loop_own_sender');

  const pauseRes = await api(`/api/v1/webhooks/${created.webhook.id}/enabled`, { enabled: false });
  assert.equal(pauseRes.status, 200);
  assert.deepEqual(enabledCalls, [['trg_gmail_001', false]]);

  const delRes = await api(`/api/v1/webhooks/${created.webhook.id}/delete`, {});
  assert.equal(delRes.status, 200);
  assert.deepEqual(deletedCalls, ['trg_gmail_001']);
});

test('ComposioClient calls v3 /trigger_instances endpoints and treats 410 delete as already gone', async () => {
  const seen: { url: string; method: string; body: unknown }[] = [];
  const client = new ComposioClient({
    key: 'test-composio-key',
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      seen.push({ url, method, body });
      if (method === 'POST' && url.endsWith('/trigger_instances/GOOGLESUPER_NEW_MESSAGE/upsert')) {
        return new Response(JSON.stringify({ trigger_id: 'ti_live_001', type: 'poll' }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (method === 'PATCH' && url.endsWith('/trigger_instances/manage/ti_live_001')) {
        return new Response(JSON.stringify({ status: 'success' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (method === 'DELETE' && url.endsWith('/trigger_instances/manage/ti_live_001')) {
        return new Response(
          JSON.stringify({ error: { slug: 'TriggerInstance_TriggerInstanceGone' } }),
          {
            status: 410,
            headers: { 'content-type': 'application/json' },
          },
        );
      }
      return new Response('not found', { status: 404 });
    },
  });

  const upserted = await client.upsertTrigger({
    slug: 'GOOGLESUPER_NEW_MESSAGE',
    connectedAccountId: 'ca_123',
    userId: 'usr_123',
    triggerConfig: { query: 'from:alerts@example.test' },
  });
  assert.equal(upserted.triggerId, 'ti_live_001');

  await client.setTriggerEnabled('ti_live_001', false);
  await client.deleteTrigger('ti_live_001');

  assert.deepEqual(
    seen.map((item) => [item.method, new URL(item.url).pathname]),
    [
      ['POST', '/api/v3.1/trigger_instances/GOOGLESUPER_NEW_MESSAGE/upsert'],
      ['PATCH', '/api/v3.1/trigger_instances/manage/ti_live_001'],
      ['DELETE', '/api/v3.1/trigger_instances/manage/ti_live_001'],
    ],
  );
  assert.deepEqual(seen[0]!.body, {
    connected_account_id: 'ca_123',
    user_id: 'usr_123',
    trigger_config: { query: 'from:alerts@example.test' },
  });
});
