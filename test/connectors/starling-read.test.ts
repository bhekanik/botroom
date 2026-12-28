import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { readStarling } from '../../server/connectors/starling/read.ts';
import {
  STARLING_HOST,
  STARLING_REVIEW_SCHEMA,
  ensureStarlingReviewSchema,
  starlingScopeAuditId,
} from '../../server/vault/starling-credential.ts';
import {
  SAVED_STARLING,
  reviewSavedStarling,
  savedStarlingView,
} from '../../server/vault/starling-saved.ts';
import { Vault } from '../../server/vault/vault.ts';

const token = 'mock-Starling-bearer.123456789';
const owner = { account: 'owner', botId: 'bot' };
const name = 'dedicated_starling_test_key';
const accountUid = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const accounts = { action: 'accounts' };
const feed = {
  action: 'settled_transactions',
  accountUid,
  from: '2026-12-01T00:00:00.000Z',
  to: '2026-12-02T00:00:00Z',
};
const amount = { currency: 'GBP', minorUnits: 1250 };
const item = {
  feedItemUid: accountUid,
  direction: 'OUT',
  transactionTime: feed.from,
  settlementTime: '2026-12-02T00:00:00.123456Z',
  amount,
  counterPartyName: token,
  reference: token,
};

function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const vault = new Vault(db, 'synthetic-encryption-key');
  vault.owns = (account, bot) => account === 'owner' && ['bot', 'other-bot'].includes(bot);
  vault.save(
    'owner',
    {
      name,
      botId: owner.botId,
      use: { hosts: [STARLING_HOST], commands: ['curl'] },
    },
    { value: token },
  );
  db.exec(STARLING_REVIEW_SCHEMA);
  const fetcher = t.mock.fn<typeof fetch>(async () =>
    Response.json({
      accounts: [{ accountUid, currency: 'GBP', name: token, defaultCategory: accountUid }],
    }),
  );
  const decrypt = t.mock.method(vault, 'value');
  const read = (input: unknown = accounts, principal = owner) =>
    readStarling(vault, principal, input, { fetcher });
  const scope = (serverConnector: string, hosts = [STARLING_HOST], commands: string[] = []) =>
    db
      .prepare('UPDATE vault_secrets SET uses=? WHERE name=?')
      .run(JSON.stringify({ serverConnector, hosts, commands }), name);
  const review = ({
    host = STARLING_HOST,
    usage = 'starling_read',
    reviewedBy = owner.account,
    field = 'value',
  } = {}) => {
    const secret = vault.row(owner.account, name)!;
    db.prepare(
      'INSERT OR REPLACE INTO starling_credential_reviews VALUES (?,?,?,?,?,?,?,?,?,?,NULL)',
    ).run(
      owner.account,
      owner.botId,
      reviewedBy,
      secret.id,
      name,
      secret.version,
      field,
      host,
      usage,
      starlingScopeAuditId(vault, owner.account, name),
    );
  };
  return { db, vault, decrypt, fetcher, read, scope, review };
}

test('only reviewed GET routes send the token, and results omit upstream text and unrelated identifiers', async (t) => {
  const f = fixture(t);
  f.scope('starling_read');
  f.review();
  const a = await f.read();
  assert.deepEqual(a, { ok: true, data: { accounts: [{ accountUid, currency: 'GBP' }] } });
  f.fetcher.mock.mockImplementationOnce(async () =>
    Response.json({
      clearedBalance: { ...amount, minorUnits: -1250 },
      effectiveBalance: amount,
      name: token,
    }),
  );
  const balance = await f.read({ action: 'balance', accountUid });
  assert.deepEqual(balance, {
    ok: true,
    data: {
      clearedBalance: { ...amount, minorUnits: -1250 },
      effectiveBalance: amount,
    },
  });
  f.fetcher.mock.mockImplementationOnce(async () =>
    Response.json({ feedItems: Array(501).fill(item) }),
  );
  const transactions = await f.read(feed);
  const { counterPartyName: _name, reference: _reference, ...projected } = item;
  assert.deepEqual(transactions, {
    ok: true,
    data: { truncated: true, transactions: Array(500).fill(projected) },
  });

  const [aCall, bCall, fCall] = f.fetcher.mock.calls;
  assert.equal(String(aCall!.arguments[0]), `https://${STARLING_HOST}/api/v2/accounts`);
  assert.equal(
    String(bCall!.arguments[0]),
    `https://${STARLING_HOST}/api/v2/accounts/${accountUid}/balance`,
  );
  const feedUrl = new URL(String(fCall!.arguments[0]));
  assert.equal(feedUrl.origin, `https://${STARLING_HOST}`);
  assert.equal(feedUrl.pathname, `/api/v2/feed/account/${accountUid}/settled-transactions-between`);
  assert.deepEqual(
    [...feedUrl.searchParams],
    [
      ['minTransactionTimestamp', feed.from],
      ['maxTransactionTimestamp', feed.to],
    ],
  );
  for (const {
    arguments: [, init],
  } of f.fetcher.mock.calls) {
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.body, undefined);
    assert.deepEqual(init?.headers, {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    });
  }
  const audit = f.vault.audit('owner');
  assert.equal(
    audit.filter((entry) => entry.event === 'used' && entry.detail === 'starling_read').length,
    3,
  );
  assert.ok(!JSON.stringify({ a, balance, transactions, audit }).includes(token));
});

test('malformed input is rejected before decryption or HTTP', async (t) => {
  const f = fixture(t);
  f.scope('starling_read');
  f.review();
  for (const input of [
    null,
    [],
    {},
    { action: 'payment' },
    { ...accounts, method: 'POST' },
    { ...accounts, url: 'https://example.test' },
    { ...accounts, headers: {} },
    { action: 'balance', accountUid: accountUid + '/payments' },
    { action: 'balance', accountUid: accountUid + '\n' },
    { action: 'balance', accountUid: 2 },
    { ...feed, from: '2026-02-30T00:00:00Z' },
    { ...feed, from: feed.from + '&x=1' },
    { ...feed, to: '2027-03-01T00:00:00Z' },
    { ...feed, to: feed.from },
    { ...feed, maxTransactionTimestamp: feed.to },
    { ...feed, to: undefined },
  ])
    assert.deepEqual(await f.read(input), { ok: false, error: 'invalid_arguments' });
  assert.equal(f.decrypt.mock.callCount(), 0);
  assert.equal(f.fetcher.mock.callCount(), 0);
});

test('legacy use, missing review, wrong scope or principal, and revocation fail before decryption', async (t) => {
  const f = fixture(t);
  const denied = { ok: false, error: 'not_authorized' };
  assert.deepEqual(await f.read(), denied);
  f.review();
  assert.deepEqual(await f.read(), denied);
  f.scope('starling_read', [STARLING_HOST], ['curl']);
  assert.deepEqual(await f.read(), denied);
  f.scope('starling_read', ['*.starlingbank.com']);
  assert.deepEqual(await f.read(), denied);
  f.scope('curl');
  assert.deepEqual(await f.read(), denied);
  f.scope('starling_read');
  for (const wrong of [
    { host: 'example.test' },
    { usage: 'curl' },
    { reviewedBy: 'other' },
    { field: 'missing' },
  ]) {
    f.review(wrong);
    assert.deepEqual(await f.read(), denied);
  }
  f.review();
  assert.deepEqual(await f.read(accounts, { ...owner, account: 'other' }), denied);
  assert.deepEqual(await f.read(accounts, { ...owner, botId: 'other-bot' }), denied);
  f.vault.owns = null;
  assert.deepEqual(await f.read(), denied);
  f.vault.owns = () => true;
  f.db.exec('UPDATE starling_credential_reviews SET revokedAt=1');
  assert.deepEqual(await f.read(), denied);
  f.review();
  assert.equal(f.decrypt.mock.callCount(), 0);
  f.vault.update(owner.account, name, { botIds: [] });
  f.decrypt.mock.resetCalls();
  assert.deepEqual(await f.read(), denied);
  assert.equal(f.decrypt.mock.callCount(), 0);
  f.vault.allowBot(owner.account, name, owner.botId);
  f.decrypt.mock.resetCalls();
  assert.deepEqual(await f.read(), denied);
  assert.equal(f.decrypt.mock.callCount(), 0);
  assert.equal(f.fetcher.mock.callCount(), 0);
});

test('credential replacement invalidates review, and the connector key cannot resolve through command or fill', async (t) => {
  const f = fixture(t);
  const ref = '{{secret:' + name + '}}';
  assert.equal(f.vault.resolve(ref, owner), `'${token}'`);
  f.scope('starling_read');
  f.review();
  assert.deepEqual(f.vault.listFor(owner.account, owner.botId), []);
  assert.throws(() => f.vault.resolve(ref, owner), /available to this bot/);
  assert.throws(() => f.vault.fillValue(name, owner), /available to this bot/);
  assert.throws(
    () => f.vault.update(owner.account, name, { use: { commands: ['curl'] } }),
    /owner review/,
  );
  f.vault.replace(owner.account, name, { value: 'replacement-fake-token' });
  f.decrypt.mock.resetCalls();
  assert.deepEqual(await f.read(), { ok: false, error: 'not_authorized' });
  assert.equal(f.decrypt.mock.callCount(), 0);
  assert.equal(f.fetcher.mock.callCount(), 0);
});

test('redirects, upstream failures, invalid JSON, oversized streams and echoed tokens produce safe results', async (t) => {
  const f = fixture(t);
  f.scope('starling_read');
  f.review();
  const jsonHeaders = { 'content-type': 'application/json' };
  const failures = [
    () => Response.redirect('https://example.test/'),
    () => new Response(token, { status: 401 }),
    () => new Response(token),
    () => new Response(token, { headers: jsonHeaders }),
    () => new Response(new Uint8Array(1024 * 1024 + 1), { headers: jsonHeaders }),
    () => new Response('{}', { headers: { ...jsonHeaders, 'content-length': '1048577' } }),
    () => Response.json({ accounts: [{ accountUid: token, currency: 'GBP' }] }),
    () => {
      throw new Error(token);
    },
  ];
  for (const failure of failures) {
    f.fetcher.mock.mockImplementationOnce(async () => failure());
    assert.deepEqual(await f.read(), { ok: false, error: 'upstream_error' });
  }
  f.fetcher.mock.mockImplementationOnce(async () => new Response(token, { status: 429 }));
  assert.deepEqual(await f.read(), { ok: false, error: 'rate_limited' });
  assert.equal(f.fetcher.mock.callCount(), failures.length + 1);
  f.vault.replace(owner.account, name, { value: accountUid });
  f.review();
  assert.deepEqual(await f.read(), { ok: false, error: 'upstream_error' });
  const audit = JSON.stringify(f.vault.audit(owner.account));
  assert.ok(!audit.includes(token));
  assert.ok(!audit.includes(accountUid));
});

test('the deadline also covers body reads, and a cancelled run never decrypts', async (t) => {
  const f = fixture(t);
  f.scope('starling_read');
  f.review();
  assert.deepEqual(
    await readStarling(f.vault, owner, accounts, {
      signal: AbortSignal.abort(token),
      fetcher: f.fetcher,
    }),
    { ok: false, error: 'cancelled' },
  );
  assert.equal(f.decrypt.mock.callCount(), 0);
  const deadline = new AbortController();
  const timeout = t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  f.fetcher.mock.mockImplementationOnce(
    async (_url, init) =>
      new Response(
        new ReadableStream({
          pull(controller) {
            init!.signal!.addEventListener('abort', () => controller.error(new Error(token)), {
              once: true,
            });
            queueMicrotask(() => deadline.abort(token));
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
  );
  assert.deepEqual(await f.read(), { ok: false, error: 'timeout' });
  assert.deepEqual(timeout.mock.calls[0]?.arguments, [8000]);
});

test('revoking the grant during a read discards the response', async (t) => {
  const f = fixture(t);
  f.scope('starling_read');
  f.review();
  f.fetcher.mock.mockImplementationOnce(async () => {
    f.vault.remove(owner.account, name);
    return Response.json({ accounts: [] });
  });
  assert.deepEqual(await f.read(), { ok: false, error: 'not_authorized' });
});

test('saved Starling key supports sharing across explicit bots without revoking already-approved bots', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const vault = new Vault(db, 'synthetic-encryption-key');
  vault.owns = (account, bot) =>
    account === 'owner' && ['finance-bot', 'accountant-bot', 'third-bot'].includes(bot);
  vault.add(
    'owner',
    {
      name: SAVED_STARLING,
      label: 'Starling read-only API token',
      botIds: ['finance-bot'],
      knownBotIds: ['finance-bot', 'accountant-bot', 'third-bot'],
      use: { hosts: [STARLING_HOST], commands: ['curl'] },
    },
    { value: token },
  );
  const fetcher = t.mock.fn<typeof fetch>(async () =>
    Response.json({
      accounts: [{ accountUid, currency: 'GBP', name: 'Joint', defaultCategory: accountUid }],
    }),
  );

  const initialView = savedStarlingView(vault, 'owner');
  assert.ok(initialView);
  assert.equal(initialView.approved, false);
  reviewSavedStarling(vault, 'owner', {
    action: 'approve',
    botId: initialView.botId,
    fingerprint: initialView.fingerprint,
  });
  assert.equal(
    (await readStarling(vault, { account: 'owner', botId: 'finance-bot' }, accounts, { fetcher }))
      .ok,
    true,
  );
  assert.deepEqual(
    await readStarling(vault, { account: 'owner', botId: 'accountant-bot' }, accounts, { fetcher }),
    { ok: false, error: 'not_authorized' },
  );

  vault.update('owner', SAVED_STARLING, {
    botIds: ['finance-bot', 'accountant-bot'],
    knownBotIds: ['finance-bot', 'accountant-bot', 'third-bot'],
  });
  assert.equal(
    (await readStarling(vault, { account: 'owner', botId: 'finance-bot' }, accounts, { fetcher }))
      .ok,
    true,
  );
  assert.deepEqual(
    await readStarling(vault, { account: 'owner', botId: 'accountant-bot' }, accounts, { fetcher }),
    { ok: false, error: 'not_authorized' },
  );

  const expandedView = savedStarlingView(vault, 'owner');
  assert.ok(expandedView);
  assert.equal(expandedView.approved, false);
  reviewSavedStarling(vault, 'owner', {
    action: 'approve',
    botId: expandedView.botId,
    fingerprint: expandedView.fingerprint,
  });
  assert.equal(savedStarlingView(vault, 'owner')?.approved, true);
  assert.equal(
    (await readStarling(vault, { account: 'owner', botId: 'finance-bot' }, accounts, { fetcher }))
      .ok,
    true,
  );
  assert.equal(
    (
      await readStarling(vault, { account: 'owner', botId: 'accountant-bot' }, accounts, {
        fetcher,
      })
    ).ok,
    true,
  );

  vault.update('owner', SAVED_STARLING, {
    botIds: ['accountant-bot'],
    knownBotIds: ['finance-bot', 'accountant-bot', 'third-bot'],
  });
  assert.deepEqual(
    await readStarling(vault, { account: 'owner', botId: 'finance-bot' }, accounts, { fetcher }),
    { ok: false, error: 'not_authorized' },
  );
  assert.equal(
    (
      await readStarling(vault, { account: 'owner', botId: 'accountant-bot' }, accounts, {
        fetcher,
      })
    ).ok,
    true,
  );

  vault.update('owner', SAVED_STARLING, { allBots: true });
  assert.equal(savedStarlingView(vault, 'owner'), undefined);
  assert.deepEqual(
    await readStarling(vault, { account: 'owner', botId: 'accountant-bot' }, accounts, { fetcher }),
    { ok: false, error: 'not_authorized' },
  );
});

test('ensureStarlingReviewSchema upgrades legacy invalidate_saved_starling trigger in place', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE vault_secrets (
    id TEXT PRIMARY KEY, account TEXT NOT NULL, name TEXT NOT NULL, label TEXT NOT NULL, purpose TEXT NOT NULL,
    fields TEXT NOT NULL, uses TEXT NOT NULL, bots TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
    created INTEGER NOT NULL, updated INTEGER NOT NULL, lastUsed INTEGER, UNIQUE(account, name));
  CREATE TABLE starling_credential_reviews (
    account TEXT NOT NULL, botId TEXT NOT NULL, reviewedBy TEXT NOT NULL, secretId TEXT NOT NULL,
    secretName TEXT NOT NULL, secretVersion INTEGER NOT NULL, field TEXT NOT NULL, host TEXT NOT NULL,
    usage TEXT NOT NULL, scopeAuditId INTEGER NOT NULL, revokedAt INTEGER, PRIMARY KEY (account, botId));
  CREATE TRIGGER invalidate_saved_starling
  AFTER UPDATE OF bots,uses,fields,version ON vault_secrets
  WHEN OLD.bots<>NEW.bots OR OLD.uses<>NEW.uses OR OLD.fields<>NEW.fields OR OLD.version<>NEW.version
  BEGIN
    DELETE FROM starling_credential_reviews WHERE secretId=OLD.id AND usage='starling_saved_read';
  END;`);

  ensureStarlingReviewSchema(db);
  const trigger = db
    .prepare(
      `SELECT sql FROM sqlite_master WHERE type='trigger' AND name='invalidate_saved_starling'`,
    )
    .get() as { sql: string };
  assert.ok(!trigger.sql.includes('OLD.bots<>NEW.bots'));
  const pruneTrigger = db
    .prepare(
      `SELECT sql FROM sqlite_master WHERE type='trigger' AND name='prune_saved_starling_bots'`,
    )
    .get() as { sql?: string } | undefined;
  assert.ok(pruneTrigger?.sql);
});
