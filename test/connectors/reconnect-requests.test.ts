import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AppConnections } from '../../server/connectors/managed/app-connections.ts';
import { KeyedLock } from '../../server/store/keyed-lock.ts';
import { FixtureComposio } from '../support/app-connections-fixture.ts';
import type { TestContext } from 'node:test';

const ISSUES = { owner: 'octo-org', repo: 'fixture' };
const SLUG = 'GITHUB_LIST_REPOSITORY_ISSUES';

function unit(t: TestContext, shared?: { db: DatabaseSync; broker: FixtureComposio }) {
  const db = shared?.db ?? new DatabaseSync(':memory:'),
    broker = shared?.broker ?? new FixtureComposio(),
    locks = new KeyedLock();
  if (!shared) t.after(() => db.close());
  let changes = 0;
  const apps = new AppConnections({
    db,
    key: 'synthetic-reconnect-key',
    broker,
    assertPrivate: () => {},
    lock: (key, work) => locks.run(key, work),
    place: (account, chatId) => (account === 'owner' ? (chatId ?? 'home-chat') : null),
    changed: () => changes++,
  });
  const change = (value: unknown) => apps.change('owner', value);
  const requests = () =>
    db
      .prepare(
        'SELECT id,account,connectionId,chatId,title,status FROM app_reconnect_requests ORDER BY created,rowid',
      )
      .all() as {
      id: string;
      account: string;
      connectionId: string;
      chatId: string;
      title: string;
      status: string;
    }[];
  const github = async () => {
    await change({ action: 'connect', app: 'github' });
    await change({ action: 'check' });
    return apps.view('owner').apps.find((app) => app.id === 'github')!.connections[0]!;
  };
  const breakIn = (connectionId: string, chatId: string) =>
    assert.rejects(apps.execute('owner', connectionId, SLUG, ISSUES, { botIds: ['bot'], chatId }), {
      reason: 'needs_reconnect',
    });
  return {
    db,
    broker,
    apps,
    change,
    requests,
    github,
    breakIn,
    changes: () => changes,
  };
}

test('a break raises one request in the chat that met it, and later failures add none', async (t) => {
  const f = unit(t);
  const account = await f.github();
  f.broker.expire('octo-fixture');
  await f.breakIn(account.id, 'chat-a');
  assert.deepEqual(
    f.requests().map((row) => [row.account, row.connectionId, row.chatId, row.status, row.title]),
    [['owner', account.id, 'chat-a', 'pending', 'Sign in again to GitHub (octo-fixture)']],
  );
  assert.equal(f.changes(), 1);

  await f.change({ action: 'check' });
  await assert.rejects(
    f.apps.execute('owner', account.id, SLUG, ISSUES, { botIds: ['bot'], chatId: 'chat-b' }),
    { reason: 'needs_reconnect' },
  );
  const read = await f.apps.read('owner', 'github_issues', ISSUES, {
    botIds: ['bot'],
    chatId: 'chat-b',
  });
  assert.equal(read!.status, 'needs_reconnect');
  f.apps.reconcileReconnects();
  assert.equal(f.requests().length, 1, 'one request for one break, however often bots meet it');
  assert.equal(f.changes(), 1);
});

test('signing in again answers the request, and a second break raises a new one', async (t) => {
  const f = unit(t);
  const account = await f.github();
  f.broker.expire('octo-fixture');
  await f.breakIn(account.id, 'chat-a');
  const [first] = f.requests();

  await f.change({ action: 'reconnect', connectionId: account.id });
  await f.change({ action: 'check' });
  assert.equal(
    f.apps.view('owner').apps.find((app) => app.id === 'github')!.connections[0]!.state,
    'ready',
  );
  assert.deepEqual(
    f.requests().map((row) => [row.id, row.status]),
    [[first!.id, 'answered']],
  );
  assert.deepEqual(f.apps.reconnects.open(), []);

  f.broker.expire('octo-fixture');
  await f.change({ action: 'check' });
  const open = f.apps.reconnects.open();
  assert.equal(open.length, 1);
  assert.notEqual(open[0]!.id, first!.id, 'a new break is a new request');
  assert.equal(open[0]!.chatId, 'home-chat', 'a break found in Settings has no chat of its own');
});

test('removing a broken connection withdraws its request', async (t) => {
  const f = unit(t);
  const account = await f.github();
  f.broker.expire('octo-fixture');
  await f.breakIn(account.id, 'chat-a');
  await f.change({ action: 'remove', connectionId: account.id });
  assert.deepEqual(
    f.requests().map((row) => row.status),
    ['withdrawn'],
  );
});

test('at start, a connection that is already broken gets its request, and a settled one is closed', async (t) => {
  const db = new DatabaseSync(':memory:'),
    broker = new FixtureComposio();
  t.after(() => db.close());
  const before = unit(t, { db, broker });
  const account = await before.github();
  broker.expire('octo-fixture');
  await before.change({ action: 'check' });
  db.exec('DELETE FROM app_reconnect_requests');
  db.prepare(
    "INSERT INTO app_reconnect_requests (id,account,connectionId,chatId,title,status,created) VALUES ('stale','owner','gone-connection','chat-z','Sign in again','pending',1)",
  ).run();

  const after = unit(t, { db, broker });
  after.apps.reconcileReconnects();
  assert.deepEqual(
    after
      .requests()
      .map((row) => [
        row.id === 'stale' ? 'stale' : 'new',
        row.connectionId,
        row.chatId,
        row.status,
      ]),
    [
      ['stale', 'gone-connection', 'chat-z', 'withdrawn'],
      ['new', account.id, 'home-chat', 'pending'],
    ],
  );
  after.apps.reconcileReconnects();
  assert.equal(after.apps.reconnects.open().length, 1, 'a second start raises no duplicate');
});

test('a break with nowhere to show it raises nothing until a place exists', async (t) => {
  const db = new DatabaseSync(':memory:'),
    locks = new KeyedLock(),
    broker = new FixtureComposio();
  t.after(() => db.close());
  let home: string | null = null;
  const apps = new AppConnections({
    db,
    key: 'synthetic-reconnect-key',
    broker,
    assertPrivate: () => {},
    lock: (key, work) => locks.run(key, work),
    place: () => home,
  });
  await apps.change('owner', { action: 'connect', app: 'github' });
  await apps.change('owner', { action: 'check' });
  broker.expire('octo-fixture');
  await apps.change('owner', { action: 'check' });
  assert.deepEqual(apps.reconnects.open(), []);
  home = 'first-chat';
  apps.reconcileReconnects();
  assert.deepEqual(
    apps.reconnects.open().map((row) => row.chatId),
    ['first-chat'],
  );
});
