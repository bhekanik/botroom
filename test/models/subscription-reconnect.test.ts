import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createRuntime } from '../../server/runtime/compose.ts';
import { WORKSPACE_OWNER } from '../../server/access/index.ts';
import { rosterSignals } from '../../server/bots/roster-signals.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { Runtime, RuntimeOptions } from '../../server/runtime/compose.ts';
import type { SubscriptionRuntime } from '../../server/models/subscriptions.ts';

const HOUR = 3600_000;
const REJECTED =
  'OAuth refresh failed for openai: OpenAI OAuth token request failed (400): {"error":"invalid_grant"}';
const UNKNOWN_CLIENT =
  'OAuth refresh failed for openai: OpenAI OAuth token request failed (400): { "error": "invalid_client" }';
const UNREACHABLE = 'OAuth refresh failed for openai: fetch failed';
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (condition: () => boolean, ms = 3000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(20)) if (condition()) return true;
  return false;
};
type Sent = { kind: string; botName: string; url: string };

async function workspace(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-chatgpt-expiry-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sent: Sent[] = [];
  const signIn = { saved: true, problem: null as string | null };
  let now = Date.UTC(2026, 11, 8, 12);
  const start = async () => {
    const runtime = await createRuntime(dir, {
      keySecret: 'a-test-secret-that-is-long-enough',
      clock: () => now,
      subscriptionFetch: async () => Response.json({ models: [] }),
      subscriptionAccount: () => {
        const models = createModels();
        models.setProvider(openaiProvider());
        return {
          models: fake<SubscriptionRuntime>(
            Object.assign(models, {
              isUsingSubscription: (provider: string) => signIn.saved && provider === 'openai',
              getAuth: async () => {
                if (signIn.problem) throw new Error(signIn.problem);
                return { source: 'OAuth', auth: { apiKey: 'fixture-token' } };
              },
              logout: async () => {
                signIn.saved = false;
              },
            }),
          ),
        };
      },
      push: {
        sessionActive: () => true,
        send: fake<NonNullable<NonNullable<RuntimeOptions['push']>['send']>>(
          async (_subscription, payload) => {
            sent.push(JSON.parse(payload));
            return { statusCode: 201 };
          },
        ),
      },
    });
    return runtime;
  };
  return { start, sent, signIn, later: (ms: number) => (now += ms) };
}

function subscribe(runtime: Runtime) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  runtime.push.subscribe(WORKSPACE_OWNER, 'session', {
    endpoint: 'https://fcm.googleapis.com/send/owner',
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  });
}

const asks = (runtime: Runtime, account: string = WORKSPACE_OWNER) =>
  runtime.push
    .visibleItems(runtime.attention.pending(), account)
    .filter((item) => item.target.startsWith('chatgpt-'));

test(
  'a ChatGPT sign-in that can no longer renew asks its owner once and clears when they sign in',
  { timeout: 30000 },
  async (t) => {
    const h = await workspace(t);
    const runtime = await h.start();
    t.after(() => runtime.close());
    subscribe(runtime);
    const bot = runtime.createBot({ name: 'PA' });
    const chat = await runtime.createChat(bot.id);
    assert.deepEqual(asks(runtime), []);

    h.signIn.problem = REJECTED;
    h.later(HOUR);
    await runtime.subscriptions.refreshIfStale(WORKSPACE_OWNER);
    assert.equal(runtime.subscriptions.status(WORKSPACE_OWNER).expired, true);
    assert.equal(runtime.subscriptions.status(WORKSPACE_OWNER).connected, false);
    assert.ok(await until(() => h.sent.length === 1), 'the expiry pushes once');
    const [ask] = asks(runtime);
    assert.equal(ask!.chatId, chat.id);
    assert.deepEqual(
      h.sent.map(({ kind, botName, url }) => [kind, botName, url]),
      [['needs-you', 'PA', `/b/${bot.id}/c/${chat.id}?card=${ask!.target}`]],
    );
    assert.deepEqual(asks(runtime, 'account:member'), [], 'another account never sees it');
    assert.equal(
      rosterSignals({
        items: asks(runtime),
        chats: runtime.store.chats(),
        bots: runtime.store.bots(),
      }).bots.get(bot.id)?.waiting?.label,
      'Needs you to sign in to ChatGPT again',
    );
    assert.equal(
      runtime.userRequests.context(chat.id, WORKSPACE_OWNER),
      null,
      'a bot cannot act on it, and its prompt must not change while a run falls back',
    );

    await runtime.subscriptions.refresh(WORKSPACE_OWNER);
    await pause(300);
    assert.equal(h.sent.length, 1, 'more failed checks send no second push');
    assert.equal(asks(runtime).length, 1);

    h.signIn.problem = null;
    await runtime.subscriptions.refresh(WORKSPACE_OWNER, 'signed_in');
    await pause(0);
    assert.deepEqual(asks(runtime), []);

    h.signIn.problem = REJECTED;
    await runtime.subscriptions.refresh(WORKSPACE_OWNER);
    assert.ok(await until(() => h.sent.length === 2), 'a later expiry asks again');
    await runtime.subscriptions.signOut(WORKSPACE_OWNER);
    await pause(0);
    assert.deepEqual(asks(runtime), [], 'signing out withdraws the request');
  },
);

test('a sign-in that is already rejected at start asks for a new one', async (t) => {
  const h = await workspace(t);
  let runtime = await h.start();
  const bot = runtime.createBot({ name: 'PA' });
  const chat = await runtime.createChat(bot.id);
  await runtime.close();

  h.signIn.problem = UNKNOWN_CLIENT;
  runtime = await h.start();
  t.after(() => runtime.close());
  assert.equal(runtime.models.length, 0);
  assert.equal(runtime.subscriptions.status(WORKSPACE_OWNER).expired, true);
  assert.deepEqual(
    asks(runtime).map((item) => item.chatId),
    [chat.id],
  );
});

test('a status change during shutdown leaves the request for the next start', async (t) => {
  const h = await workspace(t);
  let runtime = await h.start();
  await runtime.createChat(runtime.createBot({ name: 'PA' }).id);
  const { subscriptions } = runtime;
  await runtime.close();
  subscriptions.tell(WORKSPACE_OWNER);
  await pause(0);

  h.signIn.problem = REJECTED;
  runtime = await h.start();
  t.after(() => runtime.close());
  assert.equal(asks(runtime).length, 1);
});

test('a sign-in that could not be checked keeps its models and asks nothing', async (t) => {
  const h = await workspace(t);
  let runtime = await h.start();
  const offered = runtime.models.length;
  assert.ok(offered > 0);
  await runtime.createChat(runtime.createBot({ name: 'PA' }).id);

  h.signIn.problem = UNREACHABLE;
  h.later(HOUR);
  await runtime.subscriptions.refreshIfStale(WORKSPACE_OWNER);
  assert.equal(runtime.models.length, offered);
  assert.equal(runtime.subscriptions.status(WORKSPACE_OWNER).connected, true);
  await runtime.close();

  runtime = await h.start();
  t.after(() => runtime.close());
  assert.equal(runtime.models.length, offered, 'a start without network keeps them too');
  assert.equal(runtime.subscriptions.status(WORKSPACE_OWNER).expired, false);
  assert.deepEqual(asks(runtime), []);
});
