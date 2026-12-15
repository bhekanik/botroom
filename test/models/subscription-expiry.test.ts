import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { SubscriptionAccounts } from '../../server/models/subscriptions.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { OpenedSubscription } from '../../server/models/subscriptions.ts';

type Stream = ReturnType<typeof createAssistantMessageEventStream>;
type Call = Parameters<OpenedSubscription['guarded']['streamSimple']>;

const MODEL = { provider: 'openai', id: 'gpt-6-luna' };
const EXPIRED = fake<AssistantMessage>({
  stopReason: 'error',
  errorMessage:
    'OpenAI API error (401): {"message":"Provided authentication token is expired.","code":"token_expired"}',
});
async function accounts(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  const calls: { account: string; stream: Stream }[] = [],
    refreshes: Promise<unknown>[] = [];
  const open = (account: string) => {
    let signedIn = true;
    const models = {
      streamSimple() {
        const stream = createAssistantMessageEventStream();
        calls.push({ account, stream });
        return stream;
      },
      refresh: async () => {
        if (refreshes.length) await refreshes.shift();
      },
      login: async () => {
        signedIn = true;
      },
      logout: async () => {
        signedIn = false;
      },
    };
    return {
      models,
      guarded: models,
      choices: async () => (signedIn ? [MODEL] : []),
    } as unknown as OpenedSubscription;
  };
  const manager = () => new SubscriptionAccounts({ db, owner: 'A', open });
  const own = await manager().init();
  await own.load('B');
  t.after(async () => {
    await own.close();
    db.close();
  });
  const pending = (account: string) => {
    own.modelsFor(account)!.streamSimple(fake<Call[0]>(MODEL), fake<Call[1]>({}));
    return calls.at(-1)!.stream;
  };
  const fail = async (stream: Stream) => {
    stream.push({ type: 'error', reason: 'error', error: EXPIRED });
    stream.end(EXPIRED);
    await stream.result();
    await Promise.resolve();
  };
  return { db, own, manager, pending, fail, refreshes };
}

test('expiry is durable, account-scoped, retained on Refresh, and cleared only by renewed login', async (t) => {
  const h = await accounts(t);
  await h.fail(h.pending('A'));
  assert.equal(h.own.status('A').expired, true);
  assert.equal(h.own.status('A').connected, false);
  assert.equal(h.own.status('B').expired, false);
  assert.equal(h.own.status('B').connected, true);
  assert.equal(h.own.modelsFor('A'), null);
  await h.own.refresh('A');
  assert.equal(h.own.status('A').expired, true);
  const restarted = await h.manager().init();
  assert.equal(restarted.status('A').expired, true);
  assert.equal(restarted.modelsFor('A'), null);
  await restarted.load('B');
  assert.equal(restarted.status('B').expired, false);
  assert.equal(restarted.status('B').connected, true);
  await restarted.close();
  await h.own.start('A');
  await h.own.entry('A')!.login.flow!.done;
  assert.equal(h.own.status('A').expired, false);
  assert.equal(h.own.status('A').connected, true);
});

test('an old in-flight 401 cannot expire a completed newer login or signed-out credential', async (t) => {
  const h = await accounts(t);
  const old = h.pending('A');
  await h.own.start('A');
  await h.own.entry('A')!.login.flow!.done;
  await h.fail(old);
  assert.equal(h.own.status('A').expired, false);
  assert.equal(h.own.status('A').connected, true);
  const beforeSignOut = h.pending('A');
  await h.own.signOut('A');
  await h.fail(beforeSignOut);
  assert.equal(h.own.status('A').expired, false);
  assert.equal(h.own.status('A').connected, false);
});

test('a stale Refresh cannot restore models after sign-out or overwrite a renewed login', async (t) => {
  const h = await accounts(t);
  let release!: (value?: unknown) => void;
  h.refreshes.push(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const refresh = h.own.refresh('A');
  await Promise.resolve();
  await h.own.signOut('A');
  release();
  await refresh;
  assert.equal(h.own.modelsFor('A'), null);
  await h.own.start('A');
  await h.own.entry('A')!.login.flow!.done;
  assert.equal(h.own.status('A').connected, true);
});

test('genuine malformed requests, refusals, and cancellation never expire ChatGPT', async (t) => {
  const h = await accounts(t);
  for (const message of [
    { stopReason: 'error', errorMessage: '400 Invalid schema' },
    { stopReason: 'error', errorMessage: 'Content policy refused' },
    { stopReason: 'aborted', errorMessage: EXPIRED.errorMessage },
  ] as AssistantMessage[]) {
    const stream = h.pending('A');
    stream.end(message);
    await stream.result();
    await Promise.resolve();
    assert.equal(h.own.status('A').expired, false);
  }
});

test('a saved renewed login survives a model-refresh error and Refresh can finish reconnecting', async (t) => {
  const h = await accounts(t);
  await h.fail(h.pending('A'));
  const entry = h.own.entry('A')!;
  entry.models.refresh = async () => {
    throw new Error('fixture catalog failure after saved login');
  };
  await h.own.start('A');
  await entry.login.flow!.done;
  assert.equal(entry.login.status().flow!.status, 'failed');
  assert.match(entry.login.status().flow!.error!, /Sign-in was saved/);
  entry.models.refresh = (async () => {}) as unknown as typeof entry.models.refresh;
  await h.own.refresh('A');
  assert.equal(
    h.own.status('A').expired,
    false,
    'a successful renewed credential must not retain its predecessor’s expiry',
  );
  assert.equal(h.own.status('A').connected, true);
});
