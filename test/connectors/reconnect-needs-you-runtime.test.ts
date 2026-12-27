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
import { FixtureComposio } from '../support/app-connections-fixture.ts';
import type { Runtime, RuntimeOptions } from '../../server/runtime/compose.ts';

const MEMBER = 'account:member';
const ISSUES = { owner: 'octo-org', repo: 'fixture' };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (condition: () => boolean, ms = 3000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(20)) if (condition()) return true;
  return false;
};
type Sent = { endpoint: string; payload: { kind: string; botName: string; url: string } };

async function start(dir: string, broker: FixtureComposio, sent: Sent[]) {
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    keySecret: 'a-test-secret-that-is-long-enough',
    appConnections: { broker },
    push: {
      sessionActive: () => true,
      send: fake<NonNullable<NonNullable<RuntimeOptions['push']>['send']>>(
        async (subscription, payload) => {
          sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
          return { statusCode: 201 };
        },
      ),
    },
  });
  return runtime;
}
function subscribe(runtime: Runtime, account: string, endpoint: string) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  runtime.push.subscribe(account, 'session', {
    endpoint,
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  });
}
const reconnectItems = (runtime: Runtime, account: string) =>
  runtime.push
    .visibleItems(runtime.attention.pending(), account)
    .filter((item) => item.target.startsWith('reconnect-'));

test(
  'a connection that needs a new sign-in asks its owner once, clears on sign-in, asks again after a new break, and asks at start when already broken',
  { timeout: 30000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'botroom-reconnect-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const broker = new FixtureComposio();
    const sent: Sent[] = [];
    let runtime = await start(dir, broker, sent);
    subscribe(runtime, WORKSPACE_OWNER, 'https://fcm.googleapis.com/send/owner');
    subscribe(runtime, MEMBER, 'https://fcm.googleapis.com/send/member');
    const bot = runtime.createBot({ name: 'PA' });
    const chat = await runtime.createChat(bot.id);
    const apps = runtime.appConnections;
    await apps.change(WORKSPACE_OWNER, { action: 'connect', app: 'github' });
    await apps.change(WORKSPACE_OWNER, { action: 'check' });
    const account = apps.view(WORKSPACE_OWNER).apps.find((app) => app.id === 'github')!
      .connections[0]!;

    broker.expire('octo-fixture');
    await assert.rejects(
      apps.execute(WORKSPACE_OWNER, account.id, 'GITHUB_LIST_REPOSITORY_ISSUES', ISSUES, {
        botIds: [bot.id],
        chatId: chat.id,
      }),
      { reason: 'needs_reconnect' },
    );
    assert.ok(await until(() => sent.length === 1), 'the break pushes once');
    const [first] = reconnectItems(runtime, WORKSPACE_OWNER);
    assert.equal(first!.chatId, chat.id);
    assert.equal(first!.kind, 'input');
    assert.deepEqual(
      sent.map((push) => [
        push.endpoint,
        push.payload.kind,
        push.payload.botName,
        push.payload.url,
      ]),
      [
        [
          'https://fcm.googleapis.com/send/owner',
          'needs-you',
          'PA',
          `/b/${bot.id}/c/${chat.id}?card=${first!.target}`,
        ],
      ],
    );
    assert.deepEqual(reconnectItems(runtime, MEMBER), [], 'another account never sees it');
    const row = rosterSignals({
      items: reconnectItems(runtime, WORKSPACE_OWNER),
      chats: runtime.store.chats(),
      bots: runtime.store.bots(),
    }).bots.get(bot.id);
    assert.deepEqual(row?.waiting, {
      label: 'Needs you to sign in to an app again',
      count: 1,
      chatId: chat.id,
      card: first!.target,
    });
    const ledger = runtime.userRequests.list(chat.id, WORKSPACE_OWNER);
    assert.deepEqual(
      ledger.requests
        .filter((request) => request.kind === 'reconnect')
        .map((request) => [request.id, request.status, request.answerable, request.title]),
      [[first!.target, 'pending', true, 'Sign in again to GitHub (octo-fixture)']],
    );

    await apps.change(WORKSPACE_OWNER, { action: 'check' });
    const read = await apps.read(WORKSPACE_OWNER, 'github_issues', ISSUES, {
      botIds: [bot.id],
      chatId: chat.id,
    });
    assert.equal(read!.status, 'needs_reconnect');
    await pause(300);
    assert.equal(sent.length, 1, 'repeated failures while broken send no second push');
    assert.equal(reconnectItems(runtime, WORKSPACE_OWNER).length, 1);

    const reader = { account: WORKSPACE_OWNER, accountId: WORKSPACE_OWNER };
    const reminder = { chatId: chat.id, runId: first!.target };
    assert.equal(
      runtime.attention.seeFailure(reader, { ...reminder, chatId: 'wrong' }).saved,
      false,
    );
    assert.equal(
      runtime.attention.seeFailure({ account: MEMBER, accountId: MEMBER }, reminder).saved,
      false,
    );
    assert.equal(runtime.attention.seeFailure(reader, reminder).saved, true);
    assert.deepEqual(reconnectItems(runtime, WORKSPACE_OWNER), []);
    assert.equal(apps.reconnects.open().length, 1);
    await apps.change(WORKSPACE_OWNER, { action: 'reconnect', connectionId: account.id });
    await apps.change(WORKSPACE_OWNER, { action: 'check' });
    assert.deepEqual(reconnectItems(runtime, WORKSPACE_OWNER), [], 'signing in again clears it');
    assert.equal(
      runtime.userRequests
        .list(chat.id, WORKSPACE_OWNER)
        .requests.find((request) => request.id === first!.target)?.status,
      'answered',
    );

    broker.expire('octo-fixture');
    await apps.change(WORKSPACE_OWNER, { action: 'check' });
    assert.ok(await until(() => sent.length === 2), 'a new break pushes again');
    const [second] = reconnectItems(runtime, WORKSPACE_OWNER);
    assert.notEqual(second!.target, first!.target);
    assert.equal(
      second!.chatId,
      chat.id,
      'a break found in Settings goes to the latest conversation',
    );

    await runtime.close();
    runtime = await start(dir, broker, sent);
    runtime.store.db.exec('DELETE FROM app_reconnect_requests');
    await runtime.close();
    runtime = await start(dir, broker, sent);
    t.after(() => runtime.close());
    assert.ok(await until(() => sent.length === 3), 'an account already broken at start pushes');
    const [atStart] = reconnectItems(runtime, WORKSPACE_OWNER);
    assert.equal(atStart!.chatId, chat.id);
    assert.equal(sent.at(-1)!.payload.url, `/b/${bot.id}/c/${chat.id}?card=${atStart!.target}`);
  },
);
