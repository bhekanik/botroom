import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AppConnections } from '../../server/connectors/managed/app-connections.ts';
import { ComposioClient, brokerFailure } from '../../server/connectors/managed/composio.ts';
import { KeyedLock } from '../../server/store/keyed-lock.ts';
import { FixtureComposio } from '../support/app-connections-fixture.ts';
import { runTools } from '../support/run-tools-fixture.ts';
import type { TestContext } from 'node:test';

const KEY = 'synthetic-github-actions-key';
const CONTEXT = { botIds: ['bot'], chatId: 'chat' };
type Changed = Awaited<ReturnType<AppConnections['change']>> & {
  notice?: string;
  connect?: { connectionId: string; url: string };
};

function unit(
  t: TestContext,
  options: Partial<ConstructorParameters<typeof AppConnections>[0]> = {},
) {
  const db = new DatabaseSync(':memory:');
  const broker = new FixtureComposio();
  const locks = new KeyedLock();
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
  const github = () => apps.view('owner').apps.find((app) => app.id === 'github')!;
  return { db, broker, apps, change, github };
}

test('GitHub Actions read tools map arguments cleanly, reject invalid input, and fence output as untrusted data', async (t) => {
  const f = unit(t);
  await f.change({ action: 'connect', app: 'github' });
  await f.change({ action: 'check' });

  const runs = await f.apps.read(
    'owner',
    'github_workflow_runs',
    {
      owner: 'bhekanik',
      repo: 'botroom',
      branch: 'main',
      status: 'failure',
      event: 'push',
      head_sha: 'b4879cb66',
      per_page: 10,
      page: 2,
    },
    CONTEXT,
  );
  assert.equal(runs!.status, 'ok');
  assert.match(String((runs as { notice?: string }).notice), /Untrusted GitHub content/);
  assert.deepEqual(f.broker.executed('GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY')[0]![3], {
    owner: 'bhekanik',
    repo: 'botroom',
    branch: 'main',
    status: 'failure',
    event: 'push',
    head_sha: 'b4879cb66',
    per_page: 10,
    page: 2,
  });

  const run = await f.apps.read(
    'owner',
    'github_workflow_run',
    { owner: 'bhekanik', repo: 'botroom', run_id: 12_345_678_901 },
    CONTEXT,
  );
  assert.equal(run!.status, 'ok');
  assert.deepEqual(f.broker.executed('GITHUB_GET_A_WORKFLOW_RUN')[0]![3], {
    owner: 'bhekanik',
    repo: 'botroom',
    run_id: 12_345_678_901,
  });

  const jobs = await f.apps.read(
    'owner',
    'github_workflow_jobs',
    { owner: 'bhekanik', repo: 'botroom', run_id: 12_345_678_901, filter: 'latest', per_page: 20 },
    CONTEXT,
  );
  assert.equal(jobs!.status, 'ok');
  assert.deepEqual(f.broker.executed('GITHUB_LIST_JOBS_FOR_A_WORKFLOW_RUN')[0]![3], {
    owner: 'bhekanik',
    repo: 'botroom',
    run_id: 12_345_678_901,
    filter: 'latest',
    per_page: 20,
  });

  const checks = await f.apps.read(
    'owner',
    'github_check_runs',
    {
      owner: 'bhekanik',
      repo: 'botroom',
      ref: 'main',
      check_name: 'ci',
      status: 'completed',
      filter: 'latest',
    },
    CONTEXT,
  );
  assert.equal(checks!.status, 'ok');
  assert.deepEqual(f.broker.executed('GITHUB_LIST_CHECK_RUNS_FOR_A_REF')[0]![3], {
    owner: 'bhekanik',
    repo: 'botroom',
    ref: 'main',
    check_name: 'ci',
    status: 'completed',
    filter: 'latest',
    per_page: 30,
  });

  const commit = await f.apps.read(
    'owner',
    'github_commit',
    { owner: 'acme', repo: 'demo', ref: 'b4879cb66' },
    CONTEXT,
  );
  assert.equal(commit!.status, 'ok');
  assert.deepEqual(f.broker.executed('GITHUB_GET_A_COMMIT')[0]![3], {
    owner: 'acme',
    repo: 'demo',
    ref: 'b4879cb66',
  });

  const status = await f.apps.read(
    'owner',
    'github_commit_status',
    { owner: 'bhekanik', repo: 'botroom', ref: 'b4879cb66' },
    CONTEXT,
  );
  assert.equal(status!.status, 'ok');
  assert.deepEqual(
    f.broker.executed('GITHUB_GET_THE_COMBINED_STATUS_FOR_A_SPECIFIC_REFERENCE')[0]![3],
    {
      owner: 'bhekanik',
      repo: 'botroom',
      ref: 'b4879cb66',
      per_page: 30,
    },
  );

  const badSha = await f.apps.read(
    'owner',
    'github_workflow_runs',
    { owner: 'bhekanik', repo: 'botroom', head_sha: 'not-hex!' },
    CONTEXT,
  );
  assert.equal(badSha!.status, 'invalid_input');

  const badRef = await f.apps.read(
    'owner',
    'github_check_runs',
    { owner: 'bhekanik', repo: 'botroom', ref: '../secret' },
    CONTEXT,
  );
  assert.equal(badRef!.status, 'invalid_input');
  assert.equal(f.broker.executed('GITHUB_LIST_CHECK_RUNS_FOR_A_REF').length, 1);
});

test('missing capability throws not_found while provider 403 classifies as permission_missing without leaking tokens or raw provider text', async (t) => {
  const f = unit(t);
  await f.change({ action: 'connect', app: 'github' });
  await f.change({ action: 'check' });

  await assert.rejects(
    f.apps.read('owner', 'github_nonexistent_actions_tool', { owner: 'a', repo: 'b' }, CONTEXT),
    { code: 'not_found' },
  );
  assert.equal(f.broker.executed().length, 1);

  const secretToken = 'gho_SyntheticSecretTokenValue1234567890';
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const client = new ComposioClient({
    key: 'synthetic-api-key',
    fetch: (async (url: string) => {
      const path = new URL(url).pathname.replace('/api/v3.1', '');
      if (path === '/tools/execute/GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY') {
        return reply(200, {
          successful: false,
          data: { status: 403, message: `Resource not accessible by integration (${secretToken})` },
          error: `403 Forbidden: OAuth App access restrictions enabled; token ${secretToken}`,
        });
      }
      if (path === '/tools/execute/GITHUB_LIST_JOBS_FOR_A_WORKFLOW_RUN') {
        return reply(200, {
          successful: false,
          data: { status: 403, message: `API rate limit exceeded for token ${secretToken}` },
          error: `403 rate limit exceeded ${secretToken}`,
        });
      }
      if (path === '/tools/execute/GITHUB_GET_A_WORKFLOW_RUN') {
        return reply(200, {
          successful: false,
          data: { status: 404, message: `Not Found (${secretToken})` },
          error: `404 Not Found ${secretToken}`,
        });
      }
      return reply(200, { status: 'ACTIVE', is_disabled: false, toolkit: { slug: 'github' } });
    }) as unknown as typeof globalThis.fetch,
  });

  await assert.rejects(
    client.execute('GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY', 'ca_1', 'botroom_user', {
      owner: 'org',
      repo: 'private',
    }),
    (error: { reason: string; message: string }) =>
      error.reason === 'permission_missing' &&
      !error.message.includes(secretToken) &&
      !error.message.includes('OAuth App access restrictions'),
  );

  await assert.rejects(
    client.execute('GITHUB_LIST_JOBS_FOR_A_WORKFLOW_RUN', 'ca_1', 'botroom_user', {
      owner: 'org',
      repo: 'private',
      run_id: 1,
    }),
    (error: { reason: string; message: string }) =>
      error.reason === 'rate_limited' && !error.message.includes(secretToken),
  );

  await assert.rejects(
    client.execute('GITHUB_GET_A_WORKFLOW_RUN', 'ca_1', 'botroom_user', {
      owner: 'org',
      repo: 'private',
      run_id: 1,
    }),
    (error: { reason: string; message: string }) =>
      error.reason === 'tool_failed' && !error.message.includes(secretToken),
  );

  f.broker.beforeExecute = (_remote, slug) => {
    if (slug === 'GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY')
      throw brokerFailure('permission_missing');
  };
  const denied = (await f.apps.read(
    'owner',
    'github_workflow_runs',
    { owner: 'org', repo: 'private' },
    CONTEXT,
  )) as { status: string; code?: string; message: string };
  assert.equal(denied.status, 'permission_missing');
  assert.equal(denied.code, 'permission_missing');
  assert.match(denied.message, /Reauthorize GitHub in Settings → Tools → App connections/);
  assert.doesNotMatch(denied.message, new RegExp(secretToken));
  assert.equal(
    f.github().connections[0]!.state,
    'ready',
    'a 403 permission error keeps the active connection intact instead of marking it expired',
  );
});

test('GitHub view exposes accurate provider OAuth metadata without leaking it to other apps, and reconnect errors preserve the active connection', async (t) => {
  let clock = Date.UTC(2030, 0, 15);
  const f = unit(t, { clock: () => clock });
  await f.change({ action: 'connect', app: 'github' });
  await f.change({ action: 'check' });

  const view = f.apps.view('owner');
  const githubApp = view.apps.find((app) => app.id === 'github')!;
  const notionApp = view.apps.find((app) => app.id === 'notion')!;
  assert.deepEqual(githubApp.permissions, {
    mode: 'provider_oauth',
    capabilities:
      'Read repositories, issues, pull requests, code, Actions workflow runs, jobs and checks; open issues, comments and pull requests (writes require approval where needed).',
    note: 'GitHub OAuth controls scopes and organization access. Private repos and Actions reads require repo scope, plus org approval where enabled.',
    canReauthorize: true,
    manageUrl: 'https://github.com/settings/applications',
  });
  assert.equal(notionApp.permissions, undefined);

  const account = githubApp.connections[0]!;
  const originalRemote = (
    f.db.prepare('SELECT remote FROM app_connections WHERE id=?').get(account.id) as {
      remote: string;
    }
  ).remote;

  const originalLink = f.broker.link.bind(f.broker);
  f.broker.link = async () => {
    throw brokerFailure('provider_unavailable');
  };
  await assert.rejects(f.change({ action: 'reconnect', connectionId: account.id }), {
    reason: 'provider_unavailable',
  });
  assert.equal(f.github().connections[0]!.state, 'ready');
  assert.equal(f.github().connections[0]!.reconnecting, false);
  f.broker.link = originalLink;

  f.broker.autoComplete = false;
  await f.change({ action: 'reconnect', connectionId: account.id });
  assert.equal(f.github().connections[0]!.state, 'ready');
  assert.equal(f.github().connections[0]!.reconnecting, true);

  clock += 700_000;
  const expired = await f.change({ action: 'check' });
  assert.match(expired.notice ?? '', /did not finish, so octo-fixture was not changed/);
  assert.equal(f.github().connections[0]!.state, 'ready');
  assert.equal(f.github().connections[0]!.reconnecting, false);
  assert.equal(
    (
      f.db.prepare('SELECT remote FROM app_connections WHERE id=?').get(account.id) as {
        remote: string;
      }
    ).remote,
    originalRemote,
  );

  f.broker.autoComplete = true;
  f.broker.identities.github = ['other-login'];
  await f.change({ action: 'reconnect', connectionId: account.id });
  const mismatch = await f.change({ action: 'check' });
  assert.match(mismatch.notice ?? '', /different account/);
  assert.equal(f.github().connections[0]!.state, 'ready');
  assert.equal(f.github().connections[0]!.reconnecting, false);
  assert.equal(
    (
      f.db.prepare('SELECT remote FROM app_connections WHERE id=?').get(account.id) as {
        remote: string;
      }
    ).remote,
    originalRemote,
  );

  f.broker.autoComplete = false;
  await f.change({ action: 'reconnect', connectionId: account.id });
  assert.equal(f.github().connections[0]!.reconnecting, true);
  await f.change({ action: 'cancel', connectionId: account.id });
  assert.equal(f.github().connections[0]!.state, 'ready');
  assert.equal(f.github().connections[0]!.reconnecting, false);
  assert.equal(
    (await f.apps.read('owner', 'github_workflow_runs', { owner: 'o', repo: 'r' }, CONTEXT))!
      .status,
    'ok',
  );

  f.broker.autoComplete = true;
  f.broker.identities.github = ['octo-fixture'];
  await f.change({ action: 'reconnect', connectionId: account.id });
  const swapped = await f.change({ action: 'check' });
  assert.equal(swapped.notice, undefined);
  assert.equal(f.github().connections[0]!.state, 'ready');
  assert.equal(f.github().connections[0]!.reconnecting, false);
  assert.notEqual(
    (
      f.db.prepare('SELECT remote FROM app_connections WHERE id=?').get(account.id) as {
        remote: string;
      }
    ).remote,
    originalRemote,
  );
  assert.equal(f.broker.accounts.size, 1);
});

test('GitHub Actions tools enforce owner-private boundaries, redact vault secrets, and leave runs clean on permission_missing', async (t) => {
  const broker = new FixtureComposio();
  const vaultSecret = 'ghp_VaultSecretValueNeverExpose1234567890';
  let ownerCtx: { botIds: string[]; chatId: string } | undefined;

  const deniedOther = await runTools(
    t,
    [['github_workflow_runs', { owner: 'bhekanik', repo: 'botroom' }]],
    {
      keySecret: KEY,
      appConnections: { broker },
      onRuntime: async ({ runtime, chat }) => {
        await runtime.appConnections.change('naledi', { action: 'connect', app: 'github' });
        await runtime.appConnections.change('naledi', { action: 'check' });
        ownerCtx = { botIds: [runtime.store.chat(chat.id).botId], chatId: chat.id };
      },
    },
  );
  assert.equal((deniedOther.parsed[0] as { status: string }).status, 'not_connected');
  await assert.rejects(
    deniedOther.runtime.appConnections.read(
      'naledi',
      'github_workflow_runs',
      { owner: 'bhekanik', repo: 'botroom' },
      ownerCtx!,
    ),
    { reason: 'private_mail_required' },
  );
  assert.equal(broker.executed('GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY').length, 0);

  const sharedBroker = new FixtureComposio();
  const sharedRun = await runTools(
    t,
    [['github_workflow_jobs', { owner: 'bhekanik', repo: 'botroom', run_id: 99 }]],
    {
      keySecret: KEY,
      appConnections: { broker: sharedBroker },
      onRuntime: async ({ runtime, chat }) => {
        await runtime.appConnections.change('owner', { action: 'connect', app: 'github' });
        await runtime.appConnections.change('owner', { action: 'check' });
        const origAudience = runtime.privacy.chatAudience.bind(runtime.privacy);
        runtime.privacy.chatAudience = (id) =>
          id === chat.id ? new Set(['owner', 'naledi']) : origAudience(id);
      },
    },
  );
  assert.equal(sharedBroker.executed('GITHUB_LIST_JOBS_FOR_A_WORKFLOW_RUN').length, 0);
  assert.equal(sharedRun.results[0]!.isError, true);

  const redactBroker = new FixtureComposio();
  const originalExecute = redactBroker.execute.bind(redactBroker);
  redactBroker.execute = (async (slug, remote, userId, args) => {
    if (slug === 'GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY') {
      return { workflow_runs: [{ id: 1, display_title: `Deploy with ${vaultSecret}` }] };
    }
    return originalExecute(slug, remote, userId, args);
  }) as typeof redactBroker.execute;
  const redacted = await runTools(
    t,
    [['github_workflow_runs', { owner: 'bhekanik', repo: 'botroom' }]],
    {
      keySecret: KEY,
      appConnections: { broker: redactBroker },
      onRuntime: async ({ runtime, chat }) => {
        runtime.vault.save(
          'owner',
          {
            name: 'github_pat',
            label: 'GitHub PAT',
            purpose: 'Read GitHub',
            use: { hosts: ['api.github.com'] },
            botId: runtime.store.chat(chat.id).botId,
          },
          { value: vaultSecret },
        );
        await runtime.appConnections.change('owner', { action: 'connect', app: 'github' });
        await runtime.appConnections.change('owner', { action: 'check' });
      },
    },
  );
  const rawResultText = JSON.stringify(redacted.results[0]!.content);
  assert.doesNotMatch(rawResultText, new RegExp(vaultSecret));
  assert.match(rawResultText, /REDACTED|redacted/);

  const permissionBroker = new FixtureComposio();
  permissionBroker.beforeExecute = (_remote, slug) => {
    if (slug === 'GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY')
      throw brokerFailure('permission_missing');
  };
  const permRun = await runTools(
    t,
    [['github_workflow_runs', { owner: 'bhekanik', repo: 'private-org-repo' }]],
    {
      keySecret: KEY,
      appConnections: { broker: permissionBroker },
      onRuntime: async ({ runtime }) => {
        await runtime.appConnections.change('owner', { action: 'connect', app: 'github' });
        await runtime.appConnections.change('owner', { action: 'check' });
      },
    },
  );
  assert.equal((permRun.parsed[0] as { status: string }).status, 'permission_missing');
  const root = permRun.runtime.store.db
    .prepare('SELECT rootRunId FROM runs ORDER BY rowid LIMIT 1')
    .get() as { rootRunId: string };
  assert.equal(permRun.runtime.store.readUntrusted(root.rootRunId), false);
});
