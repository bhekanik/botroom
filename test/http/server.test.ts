import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import { WebSocket } from 'ws';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { createProviderApplications } from '../../server/application/provider-adapter.ts';
import { CLEAN_LABEL } from '../../server/trust/trust.ts';
import { SubscriptionAccounts } from '../../server/models/subscriptions.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Preferences } from '../../server/identity/preferences.ts';
import { AccessReviews } from '../../server/policy/governance.ts';
import { Interactions } from '../../server/conversation/interactions.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { HttpRuntime, HttpServerOptions } from '../../server/entry/index.ts';
import type { GuardedModels, OpenedSubscription } from '../../server/models/index.ts';
import type { AccessCardPayload } from '../../server/policy/index.ts';
import type {
  NoComputerResult,
  WorkerMessage,
  WorkerSocket,
} from '../../server/execution/index.ts';
import type { GuardPrivacy } from '../../server/application/application-guards.ts';

type TestRuntime = HttpRuntime &
  Parameters<typeof createProviderApplications>[0]['runtime'] & {
    accessReviews: AccessReviews;
    models?: unknown[];
  };
type Parts = {
  runtime: TestRuntime;
  store: Store;
  execution: Execution;
  bot: ReturnType<Store['createBot']>;
};
type WsClient = new (
  address: string,
  options: { headers: Record<string, string> },
) => EventEmitter & { close(): void; terminate(): void };

async function fixture(
  t: TestContext,
  options: HttpServerOptions = {},
  setup: (parts: Parts) => void = () => {},
) {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  const token = 'owner-only-test-token';
  const bot = store.createBot({
    name: 'Test',
    instructions: 'Test',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Test');
  const secret = async () => {
    throw new Error('SENTINEL_PROVIDER_SECRET');
  };
  const opened = fake<OpenedSubscription>({
    models: { login: secret, refresh: secret, logout: secret },
    guarded: null as unknown as GuardedModels,
    choices: async () => [],
  });
  const subscriptions = await new SubscriptionAccounts({
    db: store.db,
    owner: 'owner',
    open: () => opened,
    shared: opened,
  }).init();
  const runtime = fake<TestRuntime>({
    store,
    execution,
    subscriptions,
    models: [],
    snapshot: async () => ({ workers: execution.workers() }),
    chatOperationReferences: {},
    requestDispatches: {},
    inputEvidence: {} as unknown as HttpRuntime['inputEvidence'],
  });
  setup({ runtime, store, execution, bot });
  const server = createHttpServer(runtime, { token, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    await subscriptions.close();
    execution.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    store.close();
  });
  const post = (
    path: string,
    data: unknown,
    auth: string | undefined = token,
    headers: Record<string, string> = {},
  ) =>
    viaV1(url, path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(auth ? { authorization: `Bearer ${auth}` } : {}),
        ...headers,
      },
      body: JSON.stringify(data),
    });
  return { server, execution, store, bot, url, post, token, runtime };
}

test('owner routes reject worker credentials and cross-origin mutations', async (t) => {
  const { execution, bot, url, post } = await fixture(t);
  assert.equal((await viaV1(url, `/api/state`)).status, 401);
  const { code } = execution.createEnrollment({
    capabilities: ['tool:node', 'workspace:test'],
    botIds: [bot.id],
  });
  const enrolled = await post('/api/worker/enroll', { code, name: 'Test' }, '');
  const identity = await enrolled.json();
  assert.equal(enrolled.status, 201);
  assert.equal(
    (await viaV1(url, `/api/nothing`, { headers: { authorization: `Bearer ${identity.token}` } }))
      .status,
    401,
  );
  assert.equal(
    (
      await post('/api/v1/about-you/entries', { text: 'x' }, undefined, {
        origin: 'https://attacker.example',
      })
    ).status,
    403,
  );
  assert.equal(execution.authenticate(identity.workerId, identity.token), true);
});

test('a subscription sign-in never returns provider secrets', async (t) => {
  const { runtime } = await fixture(t);
  const provider = createProviderApplications({
    runtime,
    privacy: null as unknown as GuardPrivacy,
    assertPrincipal: async () => {},
  });
  const principal = { account: 'owner', accountId: 'owner', context: 'test' };
  await provider.startSubscription(principal, {});
  const data = await provider.readSubscription(principal);
  assert.equal(data.flow!.status, 'failed');
  assert.doesNotMatch(JSON.stringify(data), /SENTINEL/);
  await assert.rejects(
    provider.refreshSubscription(principal, {}),
    (error: { code: string; message: string }) =>
      error.code === 'invalid_input' && !/SENTINEL/.test(error.message),
  );
});

test('policy/preferences routes require an owner and same origin; reviewed rules cannot mint executor grants', async (t) => {
  const { runtime, store, execution, post, bot } = await fixture(
    t,
    {},
    ({ runtime, store, execution }) => {
      runtime.policy = new Policy(store, { changed: () => execution.tick() });
      execution.policy = runtime.policy;
      runtime.preferences = new Preferences(store);
      runtime.preferences.policy = runtime.policy;
    },
  );
  const { code } = execution.createEnrollment({
    capabilities: ['workspace:test'],
    botIds: [bot.id],
  });
  const worker = execution.enroll({ code, name: 'Worker' });
  for (const path of [
    '/api/v1/policy/rules',
    '/api/v1/policy/rules/r/revoke',
    '/api/v1/policy/test',
    '/api/v1/policy-cards/c/decision',
    '/api/v1/policy-cards/c/narrow',
    '/api/v1/computers/w/access-grants/revoke',
  ]) {
    assert.equal((await post(path, {}, worker.token)).status, 401);
    assert.equal((await post(path, {}, '')).status, 401);
    assert.equal(
      (await post(path, {}, undefined, { origin: 'https://attacker.example' })).status,
      403,
    );
  }
  const rule = {
    scope: 'global',
    botId: bot.id,
    action: 'file_write',
    workspaceId: 'test',
    path: 'note',
    decision: 'allow',
  };
  assert.equal((await post('/api/v1/policy/rules', { rule, expectedRevision: 0 })).status, 200);
  const preview = await post('/api/v1/policy/test', {
    botId: bot.id,
    effect: { action: 'file_write', workspaceId: 'test', path: 'note' },
  });
  assert.equal((await preview.json()).data.decision, 'allow');
  const failed = execution.submit(
    { kind: 'file', action: 'write', workspaceId: 'test', path: 'note', data: 'eA==' },
    { chatId: 'chat', botId: bot.id, requestId: 'no-capability', labels: CLEAN_LABEL },
  );
  assert.equal(failed.status, 'failed');
  assert.equal((failed.result as NoComputerResult).code, 'no_eligible_computer');
  assert.equal(execution.workers()[0]!.capabilities.includes('file:write'), false);
  assert.equal(
    (await post('/api/v1/policy/rules', { rule: { ...rule, owner: true }, expectedRevision: 1 }))
      .status,
    400,
  );
  assert.equal(
    (
      await post('/api/v1/policy-cards/invented/decision', {
        fingerprint: 'x',
        decision: 'allow',
        owner: true,
      })
    ).status,
    400,
  );
  assert.equal((await post('/api/v1/policy/rules', { rule, expectedRevision: 0 })).status, 400);
});

test('real HTTP administrative review grants and revokes only the exact configured typed scope after owner authentication', async (t) => {
  let policy!: Policy;
  const { runtime, store, execution, post, bot } = await fixture(
    t,
    {},
    ({ runtime, store, execution }) => {
      policy = new Policy(store, { changed: () => execution.tick() });
      runtime.policy = policy;
      execution.policy = policy;
      const cloud = fake<ConstructorParameters<typeof AccessReviews>[3]>({
        manager: { budgetMs: 0, enabled: false, status: () => ({ computers: [] }) },
      });
      runtime.accessReviews = new AccessReviews(store, execution, policy, cloud);
      policy.applyAccess = (payload, revision) => runtime.accessReviews.apply(payload, revision);
    },
  );
  const other = store.createBot({
    name: 'Other',
    instructions: 'Other',
    provider: 'fixture',
    model: 'fixture',
  });
  const capabilities = ['workspace:scratch', 'file:read'];
  const { code } = execution.createEnrollment({ capabilities, botIds: [other.id] });
  const worker = execution.enroll({ code, name: 'Typed worker' });
  const socket = new EventEmitter() as EventEmitter & WorkerSocket;
  socket.readyState = 1;
  socket.send = () => {};
  socket.close = () => {};
  execution.attach(worker.workerId, socket);
  execution.receive(
    worker.workerId,
    fake<WorkerMessage>({ type: 'hello', inventory: { capabilities } }),
  );
  const payload = runtime.accessReviews.prepare(
    { kind: 'worker_file', workerId: worker.workerId, workspaceId: 'scratch', action: 'read' },
    'chat',
  ) as AccessCardPayload;
  const card = policy.request({
    chatId: 'chat',
    requestKey: 'access-card',
    payload,
    deadline: Date.now() + 60000,
  });
  const decision = { fingerprint: card.fingerprint, decision: 'allow' };
  const decide = `/api/v1/policy-cards/${card.id}/decision`;
  assert.equal((await post(decide, decision, worker.token)).status, 401);
  assert.equal((await post(decide, decision, '')).status, 401);
  assert.equal(
    (await post(decide, decision, undefined, { origin: 'https://attacker.example' })).status,
    403,
  );
  assert.equal(runtime.accessReviews.status().fileGrants.length, 0);
  assert.equal((await post(decide, decision)).status, 200);
  assert.equal(runtime.accessReviews.status().fileGrants.length, 1);
  const job = execution.submit(
    { kind: 'file', action: 'read', workspaceId: 'scratch', path: 'note' },
    { chatId: 'chat', botId: bot.id, requestId: 'read-after-grant', labels: CLEAN_LABEL },
  );
  assert.equal(job.status, 'running');
  const revoke = {
    botId: bot.id,
    workspaceId: 'scratch',
    action: 'read',
    expectedRevision: policy.revision,
  };
  assert.equal(
    (await post(`/api/v1/computers/${worker.workerId}/access-grants/revoke`, revoke)).status,
    200,
  );
  assert.equal(execution.job(job.id)!.status, 'cancelling');
  assert.match(execution.job(job.id)!.reason, /uncertain/);
});

test('Rung 11: the worker port answers 401 to a browser and to every connection without the worker’s credential, and logs it without the credential', async (t) => {
  const logged: string[] = [];
  const { execution, bot, url } = await fixture(t, { log: (line) => logged.push(line) });
  const { code } = execution.createEnrollment({
    capabilities: ['computer:host'],
    botIds: [bot.id],
  });
  const identity = execution.enroll({ code, name: 'Host' });
  const target = url.replace('http:', 'ws:') + `/api/worker/connect?workerId=${identity.workerId}`;
  const refused = (headers: Record<string, string>) =>
    new Promise((resolve, reject) => {
      const socket = new (WebSocket as unknown as WsClient)(target, { headers });
      socket.once('unexpected-response', (_request, response) => {
        resolve(response.statusCode);
        response.resume();
        socket.terminate();
      });
      socket.once('open', () => {
        socket.close();
        reject(new Error('connected without the credential'));
      });
      socket.on('error', () => {});
    });
  assert.equal(await refused({ authorization: `Bearer ${identity.token}`, origin: url }), 401);
  assert.match(logged[0]!, /401/);
  assert.equal(await refused({ authorization: 'Bearer not-the-credential' }), 401);
  assert.equal(await refused({ authorization: `Bearer ${identity.token}x` }), 401);
  assert.equal(await refused({}), 401);
  assert.equal((await fetch(target.replace('ws:', 'http:'))).status, 401);
  assert.equal(logged.length, 1);
  assert.equal(
    logged.some((line) => line.includes(identity.token) || line.includes('not-the-credential')),
    false,
  );
  const socket = new (WebSocket as unknown as WsClient)(target, {
    headers: { authorization: `Bearer ${identity.token}` },
  });
  await once(socket, 'open');
  socket.close();
  await once(socket, 'close');
});
