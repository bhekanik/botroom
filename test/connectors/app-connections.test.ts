import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AppConnections } from '../../server/connectors/managed/app-connections.ts';
import { ComposioClient, brokerFailure } from '../../server/connectors/managed/composio.ts';
import { KeyedLock } from '../../server/store/keyed-lock.ts';
import { FixtureComposio } from '../support/app-connections-fixture.ts';
import { runTools } from '../support/run-tools-fixture.ts';
import type { TestContext } from 'node:test';

type Changed = Awaited<ReturnType<AppConnections['change']>> & {
  notice: string;
  connect: { connectionId: string; url: string };
};
type Reply = {
  status: string;
  message: string;
  account: string;
  notice: string;
  data: { items: { title: string }[] };
};
type Ran = Awaited<ReturnType<typeof runTools>> & { parsed: Reply[] };
type Sent = { method: string; body?: string; redirect: string; headers: Record<string, string> };

const KEY = 'synthetic-app-connections-key';
const ISSUES = { owner: 'octo-org', repo: 'fixture' };

function unit(
  t: TestContext,
  options: Partial<ConstructorParameters<typeof AppConnections>[0]> = {},
) {
  const db = new DatabaseSync(':memory:'),
    broker = new FixtureComposio(),
    locks = new KeyedLock();
  t.after(() => db.close());
  const apps = new AppConnections({
    db,
    key: KEY,
    broker,
    assertPrivate: () => {},
    lock: (key, work) => locks.run(key, work),
    ...options,
  });
  const change = (value: unknown) => apps.change('owner', value) as Promise<Changed>;
  const gmail = () => apps.view('owner').apps.find((app) => app.id === 'googlesuper')!.connections;
  return { db, broker, apps, change, gmail };
}

test('connect stores the verified identity only after the sign-in finishes, and the view never shows Composio IDs', async (t) => {
  const f = unit(t);
  f.broker.autoComplete = false;
  const started = await f.change({ action: 'connect', app: 'googlesuper', services: ['gmail'] });
  assert.match(started.connect.url, /^https:\/\/connect\.example\.test\//);
  assert.deepEqual(
    f.gmail().map((c) => [c.state, c.identity]),
    [['pending', null]],
  );
  await f.change({ action: 'check' });
  assert.equal(f.gmail()[0]!.state, 'pending', 'an unfinished sign-in stays pending');
  f.broker.autoComplete = true;
  await f.change({ action: 'check' });
  assert.deepEqual(
    f.gmail().map((c) => [c.state, c.identity, c.label]),
    [['ready', 'first@example.test', 'first@example.test']],
  );
  assert.doesNotMatch(JSON.stringify(f.apps.view('owner')), /ca_|botroom_/);
  assert.match(
    f.broker.calls.find((call) => call[0] === 'link')![2] as string,
    /^botroom_[A-Za-z0-9_-]{32}$/,
    'Composio sees an opaque user ID, never the account name',
  );
  f.broker.identities.googlesuper = ['first@example.test'];
  await f.change({ action: 'connect', app: 'googlesuper', services: ['gmail'] });
  const duplicate = await f.change({ action: 'check' });
  assert.match(duplicate.notice, /already connected/);
  assert.equal(f.gmail().length, 1);
  assert.equal(f.broker.accounts.size, 1);
});

test('reconnect keeps the account only when the same identity signs in, and an expired account asks for Reconnect', async (t) => {
  const f = unit(t);
  await f.change({ action: 'connect', app: 'googlesuper', services: ['gmail'] });
  await f.change({ action: 'check' });
  const [account] = f.gmail();
  f.broker.expire('first@example.test');
  await f.change({ action: 'check' });
  assert.equal(f.gmail()[0]!.state, 'needs_reconnect');
  f.broker.identities.googlesuper = ['other@example.test'];
  await f.change({ action: 'reconnect', connectionId: account!.id, services: ['gmail'] });
  assert.equal(f.gmail()[0]!.reconnecting, true);
  const mismatch = await f.change({ action: 'check' });
  assert.match(mismatch.notice, /different account/);
  assert.deepEqual(
    f.gmail().map((c) => [c.identity, c.state, c.reconnecting]),
    [['first@example.test', 'needs_reconnect', false]],
  );
  f.broker.identities.googlesuper = ['first@example.test'];
  await f.change({ action: 'reconnect', connectionId: account!.id, services: ['gmail'] });
  await f.change({ action: 'check' });
  assert.deepEqual(
    f.gmail().map((c) => [c.id, c.state]),
    [[account!.id, 'ready']],
  );
  assert.equal(f.broker.accounts.size, 1, 'the replaced sign-in was removed from Composio');
});

test('a removal that Composio cannot finish still stops every bot, and remove can be retried', async (t) => {
  const f = unit(t);
  await f.change({ action: 'connect', app: 'github' });
  await f.change({ action: 'check' });
  const [account] = f.apps.view('owner').apps.find((app) => app.id === 'github')!.connections;
  assert.equal(account!.identity, 'octo-fixture');
  f.broker.failRemoval = true;
  const pending = await f.change({ action: 'remove', connectionId: account!.id });
  assert.match(pending.notice, /can no longer use/);
  const context = { botIds: ['bot'], chatId: 'chat' };
  assert.equal(
    (await f.apps.read('owner', 'github_issues', ISSUES, context))!.status,
    'not_connected',
  );
  assert.equal(f.broker.executed('GITHUB_LIST_REPOSITORY_ISSUES').length, 0);
  f.broker.failRemoval = false;
  await f.change({ action: 'remove', connectionId: account!.id });
  assert.equal(f.apps.view('owner').apps.find((app) => app.id === 'github')!.connections.length, 0);
});

test('one Google tool reads through App connections when no computer serves it, labelled as that route, and names both ways when neither is set up', async (t) => {
  const { parsed, runtime } = (await runTools(
    t,
    [
      ['github_issues', ISSUES],
      ['calendar_read', { from: '2030-01-01T00:00:00Z', to: '2030-01-02T00:00:00Z' }],
    ],
    { keySecret: KEY },
  )) as Ran;
  assert.equal(runtime.appConnections.available, false);
  assert.equal(parsed[0]!.status, 'not_connected');
  assert.match(parsed[0]!.message, /not set up/);
  const neither = parsed[1] as unknown as {
    status: string;
    code: string;
    orConnect: { steps: string };
  };
  assert.deepEqual(
    [neither.status, neither.code],
    ['setup_needed', 'not_installed'],
    'with no computer and no connection, the computer route says how to set it up',
  );
  assert.match(neither.orConnect.steps, /App connections, select Connect Google/);
  const broker = new FixtureComposio();
  broker.googleScopes = 'https://www.googleapis.com/auth/calendar.events.owned';
  const ready = (await runTools(
    t,
    [
      ['doc_read', { document: 'd'.repeat(30) }],
      ['calendar_read', { from: '2030-01-01', to: '2030-01-02' }],
    ],
    {
      keySecret: KEY,
      appConnections: { broker },
      onRuntime: async ({ runtime }) => {
        await runtime.appConnections.change('owner', {
          action: 'connect',
          app: 'googlesuper',
          services: ['calendar'],
        });
        await runtime.appConnections.change('owner', { action: 'check' });
      },
    },
  )) as Ran;
  const [docs, calendar] = ready.parsed as (Reply & { route: string })[];
  assert.equal(docs!.status, 'not_connected');
  assert.match(docs!.message, /Settings → Tools → App connections/);
  assert.deepEqual(
    [calendar!.status, calendar!.route, broker.executed('GOOGLESUPER_EVENTS_LIST').length],
    ['ok', 'Google Calendar through App connections', 1],
  );
  assert.deepEqual(
    Object.values(
      broker.executed('GOOGLESUPER_EVENTS_LIST')[0]![3] as Record<string, unknown>,
    ).slice(1, 3),
    ['2030-01-01T00:00:00+00:00', '2030-01-03T00:00:00+00:00'],
  );
  const root = ready.runtime.store.db
    .prepare('SELECT rootRunId FROM runs ORDER BY rowid LIMIT 1')
    .get() as { rootRunId: string };
  assert.ok(ready.runtime.store.readUntrusted(root.rootRunId));
  assert.match(
    JSON.stringify(ready.runtime.store.requestLabels(root.rootRunId)),
    /"name":"Google Calendar"/,
  );
});

test('Calendar-only consent turns off the earlier Gmail sign-in for the same Google account', async (t) => {
  const f = unit(t),
    context = { botIds: ['bot'], chatId: 'chat' };
  f.db
    .prepare(
      "INSERT INTO app_connections (id,owner,toolkit,remote,identity,label,state,createdAt,updatedAt) VALUES ('old','owner','gmail','ca_old','first@example.test','first@example.test','ready',0,0)",
    )
    .run();
  assert.equal(f.apps.accounts('owner', 'gmail', context, 'GMAIL_FETCH_EMAILS').length, 1);
  f.broker.googleScopes =
    'https://www.googleapis.com/auth/calendar.events.owned https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send';
  await f.change({ action: 'connect', app: 'googlesuper', services: ['calendar'] });
  await f.change({ action: 'check' });
  const apps = f.apps.view('owner').apps;
  const google = apps.find((app) => app.id === 'googlesuper')!.connections[0]!;
  assert.equal(
    google.id,
    'old',
    'the existing watch keeps its mailbox binding if Gmail is granted later',
  );
  assert.deepEqual(google.access, ['calendar_read', 'calendar_write']);
  assert.equal(apps.find((app) => app.id === 'gmail')!.connections[0]!.state, 'superseded');
  assert.deepEqual(f.apps.accounts('owner', 'gmail', context, 'GMAIL_FETCH_EMAILS'), []);
  await assert.rejects(f.apps.execute('owner', google.id, 'GMAIL_FETCH_EMAILS', {}, context), {
    reason: 'permission_missing',
  });
  assert.equal(f.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, 0);
  f.broker.identities.googlesuper = ['first@example.test'];
  f.broker.googleScopes = 'https://www.googleapis.com/auth/gmail.readonly';
  await f.change({ action: 'reconnect', connectionId: google.id, services: ['gmail'] });
  await f.change({ action: 'check' });
  assert.equal(
    f.apps.accounts('owner', 'gmail', context, 'GMAIL_FETCH_EMAILS')[0]?.connectionId,
    'old',
  );
  assert.deepEqual(f.apps.accounts('owner', 'gmail', context, 'GMAIL_SEND_EMAIL'), []);
  await f.change({ action: 'remove', connectionId: google.id });
  assert.deepEqual(
    f.apps.accounts('owner', 'gmail', context, 'GMAIL_FETCH_EMAILS'),
    [],
    'removal cannot turn an earlier grant back on',
  );
});

test('another person’s bot and a shared conversation never reach an account, and make no broker call', async (t) => {
  const broker = new FixtureComposio();
  let owner: { botIds: string[]; chatId: string } | undefined;
  const { runtime, parsed } = (await runTools(t, [['github_issues', ISSUES]], {
    keySecret: KEY,
    appConnections: { broker },
    onRuntime: async ({ runtime, chat }) => {
      await runtime.appConnections.change('naledi', { action: 'connect', app: 'github' });
      await runtime.appConnections.change('naledi', { action: 'check' });
      owner = { botIds: [runtime.store.chat(chat.id).botId], chatId: chat.id };
    },
  })) as Ran;
  assert.equal(
    parsed[0]!.status,
    'not_connected',
    'the owner’s bot sees only the owner’s own accounts',
  );
  await assert.rejects(runtime.appConnections.read('naledi', 'github_issues', ISSUES, owner!), {
    reason: 'private_mail_required',
  });
  await runtime.appConnections.change('owner', { action: 'connect', app: 'github' });
  await runtime.appConnections.change('owner', { action: 'check' });
  const audience = runtime.privacy.chatAudience.bind(runtime.privacy);
  runtime.privacy.chatAudience = (id) =>
    id === owner!.chatId ? new Set(['owner', 'naledi']) : audience(id);
  await assert.rejects(runtime.appConnections.read('owner', 'github_issues', ISSUES, owner!), {
    reason: 'private_mail_required',
  });
  assert.equal(broker.executed('GITHUB_LIST_REPOSITORY_ISSUES').length, 0);
});

test('calls count before they run, warn at 75%, stop at 90%, take the larger provider count, and reset next month', async (t) => {
  let time = Date.UTC(2030, 0, 15);
  const f = unit(t, { allowance: 8, clock: () => time }),
    context = { botIds: ['bot'], chatId: 'chat' };
  f.broker.reportedUsage = 2;
  await f.change({ action: 'connect', app: 'github' });
  await f.change({ action: 'check' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    f.broker.calls.filter((call) => call[0] === 'usage').length,
    1,
    'the provider is read once a day',
  );
  assert.deepEqual(f.broker.calls.find((call) => call[0] === 'usage')!.slice(1), [
    Date.UTC(2030, 0, 1),
    time,
  ]);
  assert.equal((await f.apps.read('owner', 'github_issues', ISSUES, context))!.status, 'ok');
  assert.equal((await f.apps.read('owner', 'github_issues', ISSUES, context))!.status, 'ok');
  assert.equal((await f.apps.read('owner', 'github_issues', ISSUES, context))!.status, 'ok');
  assert.doesNotMatch(f.apps.view('owner').notice, /calls used/, 'no warning below 75%');
  assert.equal((await f.apps.read('owner', 'github_issues', ISSUES, context))!.status, 'ok');
  assert.equal((await f.apps.read('owner', 'github_issues', ISSUES, context))!.status, 'ok');
  assert.match(
    f.apps.view('owner').notice,
    /6 of 7 calls used this month/,
    'the identity lookup counts too',
  );
  const concurrent: string[] = [];
  f.broker.beforeExecute = async () => {
    if (concurrent.length) return;
    concurrent.push('asked');
    concurrent[0] = (await f.apps.read('owner', 'github_issues', ISSUES, context))!.status;
  };
  assert.equal((await f.apps.read('owner', 'github_issues', ISSUES, context))!.status, 'ok');
  const made = f.broker.executed('GITHUB_LIST_REPOSITORY_ISSUES').length;
  assert.deepEqual(concurrent, ['usage_cap']);
  f.broker.beforeExecute = null;
  assert.equal((await f.apps.read('owner', 'github_issues', ISSUES, context))!.status, 'usage_cap');
  assert.equal(
    f.broker.executed('GITHUB_LIST_REPOSITORY_ISSUES').length,
    made,
    'a call at the cap never reaches the broker',
  );
  assert.match(f.apps.view('owner').notice, /reached this month’s limit/);
  time = Date.UTC(2030, 1, 1);
  f.broker.reportedUsage = 7;
  assert.equal(
    (await f.apps.read('owner', 'github_issues', ISSUES, context))!.status,
    'ok',
    'a new month starts again',
  );
  await new Promise((resolve) => setImmediate(resolve));
  const reported = f.broker.executed('GITHUB_LIST_REPOSITORY_ISSUES').length;
  assert.equal((await f.apps.read('owner', 'github_issues', ISSUES, context))!.status, 'usage_cap');
  assert.equal(f.broker.executed('GITHUB_LIST_REPOSITORY_ISSUES').length, reported);
});

test('the Composio client maps account status, never passes provider text on, and reaches only the fixed Composio address without redirects', async () => {
  const sent: {
    url: string;
    method: string;
    body: unknown;
    redirect: string;
    key: string | undefined;
  }[] = [];
  const configs: {
    id: string;
    name: string;
    status: string;
    is_composio_managed: boolean;
    toolkit: { slug: string };
    auth_scheme: string;
    credentials: { client_id: string; scopes: string[] };
  }[] = [];
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (url: string, init: Sent) => {
    sent.push({
      url: String(url),
      method: init.method,
      body: init.body ? JSON.parse(init.body) : null,
      redirect: init.redirect,
      key: init.headers['x-api-key'],
    });
    const path = new URL(url).pathname.replace('/api/v3.1', '');
    if (path === '/auth_configs' && init.method === 'GET') return reply(200, { items: configs });
    if (path === '/auth_configs') {
      const { auth_config, toolkit } = JSON.parse(init.body!);
      const id = 'ac_' + (configs.length + 1);
      if (auth_config.type === 'use_custom_auth') {
        configs.push({
          id,
          name: auth_config.name,
          status: 'ENABLED',
          is_composio_managed: false,
          toolkit,
          auth_scheme: auth_config.authScheme,
          credentials: {
            client_id: auth_config.credentials.client_id,
            scopes: auth_config.credentials.scopes.split(',').reverse(),
          },
        });
      }
      return reply(201, { auth_config: { id } });
    }
    if (path.startsWith('/auth_configs/'))
      return reply(
        200,
        configs.find((config) => config.id === path.split('/').at(-1)),
      );
    if (path === '/connected_accounts/link')
      return reply(201, {
        redirect_url: 'https://connect.composio.dev/link/lk_1',
        expires_at: '2030-01-01T00:00:00Z',
        connected_account_id: 'ca_1',
      });
    if (path === '/connected_accounts/ca_1')
      return reply(200, { status: 'EXPIRED', toolkit: { slug: 'gmail' } });
    if (path === '/project/usage/tool_calls')
      return reply(200, {
        entity_type: 'tool_calls',
        unit: 'count',
        total_quantity: '142',
        event_count: 142,
        groups: [],
      });
    if (path === '/tools/execute/proxy')
      return reply(200, {
        status: 200,
        data: {
          email: 'First@example.test',
          email_verified: 'true',
          scope: 'https://www.googleapis.com/auth/calendar.events.readonly',
        },
      });
    if (path === '/tools/execute/GMAIL_GET_PROFILE')
      return reply(200, { successful: false, data: {}, error: 'Secret provider detail' });
    return reply(500, { error: { message: 'Secret provider detail' } });
  };
  const googleClient = { clientId: 'test-google-client', clientSecret: 'test-google-secret' };
  const options = { key: 'synthetic-key', fetch: fetch as unknown as typeof globalThis.fetch };
  await assert.rejects(new ComposioClient(options).link('googlesuper', 'botroom_user', ['gmail']), {
    reason: 'not_configured',
  });
  assert.equal(sent.length, 0);
  const client = new ComposioClient({ ...options, googleClient });
  assert.deepEqual(await client.link('gmail', 'botroom_user'), {
    url: 'https://connect.composio.dev/link/lk_1',
    remote: 'ca_1',
    expiresAt: Date.parse('2030-01-01T00:00:00Z'),
  });
  await client.link('googlesuper', 'botroom_user', ['calendar']);
  await client.link('googlesuper', 'botroom_user', ['gmail']);
  await client.link('googlesuper', 'botroom_user', ['calendar']);
  assert.deepEqual(
    sent
      .filter((call) => call.url.endsWith('/auth_configs') && call.method === 'POST')
      .slice(1)
      .map((call) => call.body),
    [
      {
        toolkit: { slug: 'googlesuper' },
        auth_config: {
          type: 'use_custom_auth',
          authScheme: 'OAUTH2',
          name: 'Botroom Google v3 calendar',
          credentials: {
            client_id: googleClient.clientId,
            client_secret: googleClient.clientSecret,
            scopes:
              'https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/calendar.events.owned,https://www.googleapis.com/auth/calendar.calendarlist.readonly',
          },
        },
      },
      {
        toolkit: { slug: 'googlesuper' },
        auth_config: {
          type: 'use_custom_auth',
          authScheme: 'OAUTH2',
          name: 'Botroom Google v3 gmail',
          credentials: {
            client_id: googleClient.clientId,
            client_secret: googleClient.clientSecret,
            scopes:
              'https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/gmail.readonly,https://www.googleapis.com/auth/gmail.send,https://www.googleapis.com/auth/gmail.modify',
          },
        },
      },
    ],
  );
  assert.deepEqual(
    sent.find((call) => call.url.endsWith('/auth_configs') && call.method === 'POST')?.body,
    { toolkit: { slug: 'gmail' }, auth_config: { type: 'use_composio_managed_auth' } },
  );
  const prior = configs[0]!;
  prior.credentials.scopes.push('https://www.googleapis.com/auth/drive');
  await client.link('googlesuper', 'botroom_user', ['calendar']);
  assert.equal(configs.length, 3, 'a broader consent request cannot be reused');
  configs[2]!.credentials.client_id = 'another-google-client';
  await client.link('googlesuper', 'botroom_user', ['calendar']);
  assert.deepEqual(sent.at(-1)?.body, { auth_config_id: 'ac_4', user_id: 'botroom_user' });
  await client.link('googlesuper', 'botroom_user', ['sheets', 'docs', 'drive']);
  assert.equal(configs.at(-1)?.name, 'Botroom Google v3 drive-docs-sheets');
  assert.deepEqual(
    configs.at(-1)?.credentials.scopes.toSorted(),
    ['documents', 'drive.metadata.readonly', 'spreadsheets', 'userinfo.email'].map(
      (scope) => 'https://www.googleapis.com/auth/' + scope,
    ),
  );
  assert.equal(await client.status('ca_1', 'gmail'), 'needs_reconnect');
  await assert.rejects(client.status('ca_1', 'github'), { reason: 'schema_changed' });
  await assert.rejects(
    client.execute('GMAIL_GET_PROFILE', 'ca_1', 'botroom_user', { user_id: 'me' }),
    (error: { reason: string; message: string }) =>
      error.reason === 'tool_failed' && !error.message.includes('Secret'),
  );
  assert.deepEqual(await client.googleGrant('ca_1', 'botroom_user'), {
    email: 'first@example.test',
    access: ['calendar_read'],
  });
  assert.deepEqual(sent.find((call) => call.url.endsWith('/tools/execute/proxy'))?.body, {
    connected_account_id: 'ca_1',
    user_id: 'botroom_user',
    method: 'GET',
    endpoint: 'https://oauth2.googleapis.com/tokeninfo',
  });
  assert.equal(await client.usage(1, 2), 142);
  await assert.rejects(
    client.remove('ca_2'),
    (error: { reason: string; message: string }) =>
      error.reason === 'provider_unavailable' && !error.message.includes('Secret'),
  );
  assert.ok(
    sent.every(
      (call) =>
        call.url.startsWith('https://backend.composio.dev/api/v3.1/') &&
        call.redirect === 'error' &&
        call.key === 'synthetic-key',
    ),
  );
});

test('a late expired-sign-in result cannot bring back a connection that is being removed', async (t) => {
  const f = unit(t);
  await f.change({ action: 'connect', app: 'github' });
  await f.change({ action: 'check' });
  const [account] = f.apps.view('owner').apps.find((app) => app.id === 'github')!.connections;
  f.broker.failRemoval = true;
  f.broker.execute = async () => {
    await f.change({ action: 'remove', connectionId: account!.id });
    f.broker.expire('octo-fixture');
    throw new Error('provider failed');
  };
  await assert.rejects(
    f.apps.execute('owner', account!.id, 'GITHUB_LIST_REPOSITORY_ISSUES', ISSUES, {
      botIds: ['bot'],
      chatId: 'chat',
    }),
    /sign in again/,
  );
  assert.equal(
    f.db.prepare('SELECT state FROM app_connections WHERE id=?').get(account!.id)!.state,
    'removing',
  );
  assert.equal(
    f.apps.accounts(
      'owner',
      'github',
      { botIds: ['bot'], chatId: 'chat' },
      'GITHUB_LIST_REPOSITORY_ISSUES',
    ).length,
    0,
    'bots still cannot use it',
  );
});

test('a late expired-sign-in result for the replaced sign-in leaves the reconnected connection ready', async (t) => {
  const f = unit(t),
    slug = 'GITHUB_LIST_REPOSITORY_ISSUES',
    remoteOf = (id: string) =>
      f.db.prepare('SELECT remote FROM app_connections WHERE id=?').get(id)!.remote as string;
  await f.change({ action: 'connect', app: 'github' });
  await f.change({ action: 'check' });
  const [account] = f.apps.view('owner').apps.find((app) => app.id === 'github')!.connections,
    replaced = remoteOf(account!.id);
  f.broker.failRemoval = true;
  f.broker.beforeExecute = async (remote, called) => {
    if (called !== slug) return;
    await f.change({ action: 'reconnect', connectionId: account!.id });
    await f.change({ action: 'check' });
    f.broker.accounts.get(replaced)!.state = 'needs_reconnect';
    f.broker.failExecute.add(replaced);
  };
  await assert.rejects(
    f.apps.execute('owner', account!.id, slug, ISSUES, { botIds: ['bot'], chatId: 'chat' }),
  );
  assert.notEqual(
    remoteOf(account!.id),
    replaced,
    'the reconnect swapped the sign-in while the read was running',
  );
  assert.equal(
    f.db.prepare('SELECT state FROM app_connections WHERE id=?').get(account!.id)!.state,
    'ready',
  );
});

test('a late broker reply cannot overwrite an app_writes row that startup recovery already settled to needs_review', async (t) => {
  const outcomes: [string, string][] = [];
  const f = unit(t, {
    authorizeWrite: () => ({ decision: 'allow', cardId: 'card-late' }),
    onWriteOutcome: (cardId, outcome) => outcomes.push([cardId, outcome]),
  });
  await f.change({ action: 'connect', app: 'googlesuper', services: ['gmail'] });
  await f.change({ action: 'check' });
  let finishSend!: (value: { slug: string; account: string | null; id: string }) => void;
  const entered = new Promise<void>((begun) => {
    f.broker.send = () =>
      new Promise((resolve) => {
        finishSend = resolve;
        begun();
      });
  });
  const pending = f.apps.write(
    'owner',
    'gmail_send',
    { to: ['sam@example.test'], subject: 'Hi', body: 'Hello' },
    {
      botIds: ['bot'],
      chatId: 'chat',
      taskId: 'task',
      rootRunId: 'root',
      deadline: Date.now() + 60_000,
      trust: {},
    },
  );
  await entered;

  new AppConnections({
    db: f.db,
    key: KEY,
    broker: f.broker,
    assertPrivate: () => {},
    lock: (_k, work) => work(),
    onWriteOutcome: (cardId, outcome) => outcomes.push([cardId, outcome]),
  });
  assert.equal(
    (
      f.db.prepare('SELECT status FROM app_writes WHERE cardId=?').get('card-late') as {
        status: string;
      }
    ).status,
    'needs_review',
  );

  finishSend({ slug: 'GMAIL_SEND_EMAIL', account: 'first@example.test', id: 'msg-1' });
  await pending;
  assert.equal(
    (
      f.db.prepare('SELECT status FROM app_writes WHERE cardId=?').get('card-late') as {
        status: string;
      }
    ).status,
    'needs_review',
    'terminal needs_review row stays terminal',
  );
  assert.deepEqual(
    outcomes,
    [['card-late', 'needs_review']],
    'onWriteOutcome fires only once for the first terminal settlement',
  );
});

test('calendar_read uses the managed account even when a paired computer advertises the same service', async (t) => {
  const { EventEmitter } = await import('node:events');
  const { readFile } = await import('node:fs/promises');
  const { fake } = await import('../support/fake.ts');
  const calendar = await readFile(
    new URL('../fixtures/gog/calendar-events.json', import.meta.url),
    'utf8',
  );
  const broker = new FixtureComposio();
  broker.googleScopes = 'https://www.googleapis.com/auth/calendar.events.owned';

  broker.identities.googlesuper = ['owner@example.com'];
  let dispatches = 0;
  const attachMac = (runtime: Awaited<ReturnType<typeof runTools>>['runtime'], botId: string) => {
    const { code } = runtime.execution.createEnrollment({
      capabilities: ['tool:gog'],
      botIds: [botId],
      account: 'owner',
      access: 'off',
    });
    const worker = runtime.execution.enroll({ code, name: 'Synthetic Mac' });
    const socket = new EventEmitter() as InstanceType<typeof EventEmitter> &
      Parameters<typeof runtime.execution.attach>[1];
    socket.readyState = 1;
    socket.close = () => {
      socket.readyState = 3;
      socket.emit('close');
    };
    socket.send = (message: string) => {
      const m = JSON.parse(message);
      if (m.type !== 'execute') return;
      dispatches++;
      queueMicrotask(() =>
        runtime.execution.receive(
          worker.workerId,
          fake<Parameters<typeof runtime.execution.receive>[1]>({
            type: 'complete',
            jobId: m.job.id,
            generation: m.generation,
            status: 'completed',
            result: { output: calendar, exitCode: 0 },
          }),
        ),
      );
    };
    runtime.execution.attach(worker.workerId, socket);
    runtime.execution.receive(
      worker.workerId,
      fake<Parameters<typeof runtime.execution.receive>[1]>({
        type: 'hello',
        version: 1,
        inventory: {
          capabilities: ['tool:gog'],
          connectors: { gog: { accounts: ['owner@example.com'] } },
          platform: 'test',
          resources: { freeMemory: 1, cpuLoad: 0 },
        },
      }),
    );
    return worker;
  };

  const preChecked = (await runTools(
    t,
    [['calendar_read', { from: '2030-01-01', to: '2030-01-02' }]],
    {
      keySecret: KEY,
      appConnections: { broker },
      onRuntime: async ({ runtime, chat }) => {
        const worker = attachMac(runtime, runtime.store.chat(chat.id).botId);
        runtime.connectorChecks.record(
          'owner',
          { id: worker.workerId, name: 'Synthetic Mac' },
          'owner@example.com',
          'calendar',
          { code: 'sign_in_expired', message: 'expired' },
        );
        await runtime.appConnections.change('owner', {
          action: 'connect',
          app: 'googlesuper',
          services: ['calendar'],
        });
        await runtime.appConnections.change('owner', { action: 'check' });
      },
    },
  )) as Ran;
  const first = preChecked.parsed[0] as Reply & { route: string };
  assert.deepEqual(
    [first.status, first.route, dispatches, broker.executed('GOOGLESUPER_EVENTS_LIST').length],
    ['ok', 'Google Calendar through App connections', 0, 1],
  );

  assert.equal(preChecked.runtime.connectorChecks.problems('owner')[0]?.coveredByApp, true);
  assert.equal(
    preChecked.runtime.appConnections.readyForRead(
      'owner',
      'google_calendar_events',
      'other@example.test',
    ),
    false,
  );
  assert.equal(
    preChecked.runtime.appConnections.readyForRead(
      'owner',
      'google_drive_search',
      'owner@example.com',
    ),
    false,
  );

  const liveFallback = (await runTools(
    t,
    [['calendar_read', { from: '2030-01-01', to: '2030-01-02' }]],
    {
      keySecret: KEY,
      appConnections: { broker },
      onRuntime: async ({ runtime, chat }) => {
        attachMac(runtime, runtime.store.chat(chat.id).botId);
        await runtime.appConnections.change('owner', {
          action: 'connect',
          app: 'googlesuper',
          services: ['calendar'],
        });
        await runtime.appConnections.change('owner', { action: 'check' });
      },
    },
  )) as Ran;
  const second = liveFallback.parsed[0] as Reply & { route: string };
  assert.deepEqual(
    [second.status, second.route, dispatches, broker.executed('GOOGLESUPER_EVENTS_LIST').length],
    ['ok', 'Google Calendar through App connections', 0, 2],
  );
  assert.deepEqual(liveFallback.runtime.connectorChecks.problems('owner'), []);
  assert.equal(
    liveFallback.runtime.store.db
      .prepare("SELECT COUNT(*) AS n FROM action_continuations WHERE kind='blocked'")
      .get()!.n,
    0,
    'fallback does not leave a blocked watch',
  );
  const unavailable = (await runTools(
    t,
    [['calendar_read', { from: '2030-01-01', to: '2030-01-02' }]],
    {
      keySecret: KEY,
      appConnections: { broker },
      onRuntime: async ({ runtime, chat }) => {
        attachMac(runtime, runtime.store.chat(chat.id).botId);
        await runtime.appConnections.change('owner', {
          action: 'connect',
          app: 'googlesuper',
          services: ['calendar'],
        });
        await runtime.appConnections.change('owner', { action: 'check' });
        broker.beforeExecute = (_remote, slug) => {
          if (slug === 'GOOGLESUPER_EVENTS_LIST') throw brokerFailure('provider_unavailable');
        };
      },
    },
  )) as Ran;
  assert.equal(dispatches, 1);
  const receipt = JSON.parse(String(unavailable.parsed[0]).split('\n')[0]!);
  assert.deepEqual(
    [receipt.status, receipt.account, receipt.computer],
    ['ok', 'owner@example.com', 'Synthetic Mac'],
  );
});
