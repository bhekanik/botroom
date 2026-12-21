import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { Execution } from '../../server/execution/execution.ts';
import { Connectors } from '../../server/connectors/connectors.ts';
import { connectorArgv, CONNECTOR_CLIS } from '../../workers/protocol/connector-registry.ts';
import { AppConnections } from '../../server/connectors/managed/app-connections.ts';
import { ApplicationFailure } from '../../server/access/index.ts';
import { Mail } from '../../server/connectors/managed/mail.ts';
import { mailQuery, mxrMatches } from '../../server/connectors/managed/mxr-read.ts';
import { FixtureComposio } from '../support/app-connections-fixture.ts';
import { KeyedLock } from '../../server/store/keyed-lock.ts';
import { runTools } from '../support/run-tools-fixture.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { WorkerMessage } from '../../server/execution/index.ts';
import type { ConnectorPrivacy } from '../../server/connectors/index.ts';
import type { ConnectorStore } from '../../server/connectors/connector-types.ts';
import type { AppBroker } from '../../server/connectors/managed/composio.ts';

type Sent = {
  type: string;
  generation: number;
  job: { id: string; account: string; input?: { account: string } };
};
type Group = {
  accountId: string;
  email: string;
  freshness?: string;
  status: string;
  code?: string;
  freshnessCheckedAt: number | null;
  messages: { subject: string; messageRef: string }[];
};
type Searched = { status: string; jobId?: string; groups: Group[] };
type MailReply = { accounts: { email: string }[]; status: string; groups: Group[] };
type Ran = Awaited<ReturnType<typeof runTools>> & { parsed: MailReply[] };

const EMAIL = 'first@example.test',
  LOCAL_ID = '00112233-4455-4677-8899-aabbccddeeff';
const localResult = () =>
  JSON.stringify({
    results: [
      {
        message_id: LOCAL_ID,
        subject: 'Indexed appointment',
        from: 'sender@example.test',
        date: '2030-01-01',
      },
    ],
    paging: { has_more: false },
  });
class Socket extends EventEmitter {
  readyState = 1;
  declare reply: (m: Sent) => void;
  constructor(reply: (m: Sent) => void) {
    super();
    this.reply = reply;
  }
  send(text: string) {
    const value = JSON.parse(text);
    if (value.type === 'execute') queueMicrotask(() => this.reply(value));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

test('a worker that arrives after startup can be discovered and searched without a hosted trial', async (t) => {
  const emails = [EMAIL, 'second@example.test'];
  const input: { accountIds: string[]; freshness: string; query: { text: string } } = {
    accountIds: [],
    freshness: 'indexed',
    query: { text: 'appointment' },
  };
  const calls: { account: string }[] = [];
  const result = (await runTools(
    t,
    [
      ['mail_accounts', {}],
      ['mail_search', input],
    ],
    {
      keySecret: 'synthetic-late-mail-worker',
      onRuntime: ({ runtime, chat }) => {
        assert.equal(runtime.appConnections.available, false);
        const botId = runtime.store.chat(chat.id).botId,
          execution = runtime.execution;
        const { code } = execution.createEnrollment({
          account: 'owner',
          capabilities: ['tool:mxr'],
          botIds: [botId],
          access: 'off',
        });
        const worker = execution.enroll({ code, name: 'Late mail computer' });
        const socket = new Socket((message) => {
          calls.push(message.job.input ?? message.job);
          execution.receive(
            worker.workerId,
            fake<WorkerMessage>({
              type: 'complete',
              jobId: message.job.id,
              generation: message.generation,
              status: 'completed',
              result: { exitCode: 0, output: localResult() },
            }),
          );
        });
        execution.attach(worker.workerId, socket);
        execution.receive(
          worker.workerId,
          fake<WorkerMessage>({
            type: 'hello',
            version: 1,
            inventory: {
              capabilities: ['tool:mxr'],
              connectors: { mxr: { accounts: emails } },
              platform: 'test',
              resources: { freeMemory: 1, cpuLoad: 0 },
            },
          }),
        );
        input.accountIds.push(
          ...runtime.mail
            .accounts('owner', {
              botIds: [botId],
              chatId: chat.id,
              taskId: 'discover',
              active: () => true,
            })
            .accounts.map((account) => account!.accountId),
        );
      },
    },
  )) as Ran;
  assert.deepEqual(
    result.parsed[0]!.accounts.map((account) => account.email),
    emails,
  );
  assert.equal(result.parsed[1]!.status, 'ok');
  assert.deepEqual(
    result.parsed[1]!.groups.map((group) => group.email),
    emails,
  );
  for (const group of result.parsed[1]!.groups)
    assert.equal(group.messages[0]!.subject, 'Indexed appointment');
  assert.deepEqual(
    calls.map((call) => call.account),
    emails,
  );
});

async function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:'),
    execution = new Execution(db),
    broker = new FixtureComposio(),
    locks = new KeyedLock();
  t.after(() => {
    execution.close();
    db.close();
  });
  let privateChat = true,
    active = true,
    beforeLocal: (() => void) | null = null,
    time = Date.now();
  const calls: { account: string }[] = [];
  const assertPrivate = (owner: string, ctx: { botIds: string[] }) => {
    if (
      !privateChat ||
      owner !== 'account:alice' ||
      ctx.botIds.some((id) => !id.startsWith('alice-'))
    )
      throw new ApplicationFailure(
        'operation_denied',
        'private mail required',
        'not_accepted',
        'private_mail_required',
      );
  };
  const gmail = new AppConnections({
    db,
    key: 'fixture-key',
    broker,
    assertPrivate,
    lock: (key, work) => locks.run(key, work),
    clock: () => time,
  });
  const change = (value: unknown) => gmail.change('account:alice', value);
  const add = async (email = EMAIL) => {
    broker.identities.googlesuper = [email];
    await change({ action: 'connect', app: 'googlesuper', services: ['gmail'] });
    await change({ action: 'check' });
    return gmail
      .view('account:alice')
      .apps.find((app) => app.id === 'googlesuper')!
      .connections.find((c) => c.identity === email)!.id;
  };
  const pair = ({
    owner = 'account:alice',
    bots = ['alice-bot'],
    email = EMAIL,
    online = true,
  }: { owner?: string; bots?: string[]; email?: string; online?: boolean } = {}) => {
    const { code } = execution.createEnrollment({
      account: owner,
      capabilities: ['tool:mxr'],
      botIds: bots,
      access: 'off',
    });
    const worker = execution.enroll({ code, name: 'Mail computer' });
    const socket = new Socket((m) => {
      calls.push(m.job.input ?? m.job);
      beforeLocal?.();
      execution.receive(
        worker.workerId,
        fake<WorkerMessage>({
          type: 'complete',
          jobId: m.job.id,
          generation: m.generation,
          status: 'completed',
          result: { exitCode: 0, output: localResult() },
        }),
      );
    });
    execution.attach(worker.workerId, socket);
    execution.receive(
      worker.workerId,
      fake<WorkerMessage>({
        type: 'hello',
        version: 1,
        inventory: {
          capabilities: ['tool:mxr'],
          connectors: { mxr: { accounts: [email] } },
          platform: 'test',
          resources: { freeMemory: 1, cpuLoad: 0 },
        },
      }),
    );
    if (!online) socket.close();
    return worker.workerId;
  };
  const privacy: ConnectorPrivacy = {
    botOwner: () => 'account:alice',
    rootOf: (id) => id,
    isGroupChat: () => !privateChat,
    chatAudience: () => new Set(privateChat ? ['account:alice'] : ['account:alice', 'account:bob']),
  };
  const connectors = new Connectors({
    execution,
    privacy,
    store: fake<ConnectorStore>({ db }),
    waitMs: 1000,
  });
  const mail = new Mail({
    key: 'fixture-mail-key',
    apps: gmail,
    workers: () => execution.workers(),
    assertPrivate,
    clock: () => time,
    localSearch: (route, query, ctx) =>
      connectors.runRead(
        'mail_search',
        { query, limit: 25 },
        {
          ...route,
          googleAccount: route.account,
          computer: 'Mail computer',
          principals: ctx.botIds,
          route: 'Indexed mail',
        },
        {
          chat: { id: ctx.chatId, lineage: [] },
          bot: { id: 'alice-bot' },
          account: 'account:alice',
          requestId: `mail-${ctx.taskId}`,
        },
      ),
  });
  const context = () => ({
    botIds: ['alice-bot'],
    chatId: 'private',
    taskId: randomUUID(),
    active: () => active,
  });
  const accounts = () => mail.accounts('account:alice', context()).accounts;
  const search = (
    freshness: string,
    ids = accounts().map((a) => a.accountId),
    extra: Partial<ReturnType<typeof context>> & { allowIndexedFallback?: boolean } = {},
  ) =>
    mail.search(
      'account:alice',
      { accountIds: ids, freshness, query: { text: 'appointment' } },
      { ...context(), ...extra },
    ) as Promise<Searched>;
  return {
    db,
    mail,
    gmail,
    broker,
    add,
    pair,
    calls,
    accounts,
    search,
    context,
    change,
    execution,
    shared: () => {
      privateChat = false;
    },
    stop: () => {
      active = false;
    },
    beforeLocal: (fn: () => void) => {
      beforeLocal = fn;
    },
    advance: (ms: number) => {
      time += ms;
    },
  };
}

test('one mailbox combines independent routes; freshness chooses once and opaque references keep original IDs', async (t) => {
  const f = await setup(t);
  const connectionId = await f.add();
  const workerId = f.pair();
  assert.equal(f.accounts().length, 1);
  const [account] = f.accounts();
  assert.equal(account!.indexed, true);
  assert.equal(account!.current, true);
  const local = await f.search('indexed');
  assert.equal(local.status, 'ok');
  assert.equal(local.groups[0]!.freshnessCheckedAt, null);
  assert.equal(f.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, 0);
  const localRef = f.mail.resolveReference(
    'account:alice',
    account!.accountId,
    local.groups[0]!.messages[0]!.messageRef,
  );
  assert.equal(localRef.nativeId, LOCAL_ID);
  assert.equal(localRef.binding, workerId);
  assert.equal(localRef.threadId, undefined);
  assert.equal('id' in local.groups[0]!.messages[0]!, false);
  const current = await f.search('current');
  assert.equal(current.groups[0]!.messages[0]!.subject, 'Artificial appointment');
  const currentRef = f.mail.resolveReference(
    'account:alice',
    account!.accountId,
    current.groups[0]!.messages[0]!.messageRef,
  );
  assert.equal(currentRef.nativeId, 'abc123');
  assert.equal(currentRef.threadId, 'def123');
  assert.equal(currentRef.binding, connectionId);
  assert.equal(f.calls.length, 1);
  assert.equal(f.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, 1);
});

test('offline or ungranted local sources do not cause remote reads, and unavailable current mail falls back to an online granted mxr computer', async (t) => {
  const f = await setup(t);
  await f.add();
  f.pair({ online: false });
  f.pair({ bots: ['alice-other'] });
  f.pair({ owner: 'account:bob' });
  assert.equal(f.accounts()[0]!.indexed, false);
  assert.equal((await f.search('indexed')).groups[0]!.code, 'local_unavailable');
  assert.equal(f.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, 0);
  f.pair({ email: 'local-only@example.test' });
  const local = f.accounts().find((a) => a.email === 'local-only@example.test');
  const fell = await f.search('current', [local!.accountId]);
  assert.equal(fell.status, 'ok');
  assert.equal(fell.groups[0]!.freshness, 'indexed');
  assert.equal((fell.groups[0] as { fallbackFrom?: string }).fallbackFrom, 'current');
  assert.equal((fell.groups[0] as { route?: string }).route, 'mxr');
  assert.equal(f.calls.length, 1);
  const blocked = await f.search('current', [local!.accountId], { allowIndexedFallback: false });
  assert.equal(blocked.groups[0]!.code, 'current_unavailable');
});

test('an arrival read lists the approved account only, leaves spam out and discards mail if the conversation becomes shared during the check', async (t) => {
  const f = await setup(t);
  const connection = await f.add();
  await f.add('second@example.test');
  const inbox = f.accounts().find((account) => account.email === EMAIL);
  const original = f.broker.execute.bind(f.broker) as AppBroker['execute'];
  const queries: unknown[] = [];
  (f.broker as AppBroker).execute = async (
    tool: string,
    remote: string,
    userId: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ) => {
    const result = await original(tool, remote, userId, args, signal);
    if (tool !== 'GOOGLESUPER_FETCH_EMAILS') return result;
    assert.equal(f.broker.accounts.get(remote)!.identity, EMAIL);
    queries.push(args.query);
    return { messages: [{ messageId: 'a17', messageTimestamp: '2030-01-02T00:00:00Z' }] };
  };
  const approve = (id: string) => {
    if (id !== connection) throw new Error('Mailbox not approved');
  };
  const probe = (account: string, id: string) =>
    f.mail.arrivalIds(account, id, undefined, { ...f.context(), authorizeCurrent: approve });
  assert.deepEqual(await probe('account:alice', inbox!.accountId), {
    ids: ['a17'],
    newestAt: Date.parse('2030-01-02T00:00:00Z'),
  });
  assert.equal(queries[0], 'in:inbox -in:spam -in:trash', 'spam and trash stay out (D-729)');
  await assert.rejects(probe('account:bob', inbox!.accountId), { reason: 'private_mail_required' });
  const other = f.accounts().find((account) => account.email === 'second@example.test');
  await assert.rejects(probe('account:alice', other!.accountId), /Mailbox not approved/);
  f.broker.beforeExecute = (_remote, tool) => {
    if (tool === 'GOOGLESUPER_FETCH_EMAILS') f.shared();
  };
  await assert.rejects(probe('account:alice', inbox!.accountId), {
    reason: 'private_mail_required',
  });
});

test('account substitution is rejected before any dispatch; separate accounts retain partial failure and grant boundaries', async (t) => {
  const f = await setup(t);
  await f.add();
  await f.add('second@example.test');
  await assert.rejects(f.search('current', ['mail_unknown']), { reason: 'account_not_found' });
  await assert.rejects(
    f.mail.search(
      'account:bob',
      {
        accountIds: f.accounts().map((a) => a.accountId),
        freshness: 'current',
        query: { text: 'x' },
      },
      f.context(),
    ),
    { reason: 'private_mail_required' },
  );
  assert.equal(f.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, 0);
  f.pair();
  const partial = await f.search('indexed');
  assert.deepEqual(
    partial.groups.map((g) => g.status),
    ['ok', 'failed'],
  );
  assert.equal(partial.status, 'partial_result');
  assert.equal(
    (await f.search('current', undefined, { botIds: ['alice-bot', 'alice-delegate'] })).groups
      .length,
    2,
  );
  const before = f.broker.executed('GOOGLESUPER_FETCH_EMAILS').length;
  await assert.rejects(f.search('current', undefined, { botIds: ['alice-bot', 'bob-bot'] }), {
    reason: 'private_mail_required',
  });
  assert.equal(f.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, before);
});

test('a local response is discarded after Stop, sharing or computer revocation', async (t) => {
  for (const change of ['stop', 'shared', 'revoke'] as const)
    await t.test(change, async (t) => {
      const f = await setup(t);
      const workerId = f.pair();
      f.beforeLocal(() => (change === 'revoke' ? f.execution.revoke(workerId) : f[change]()));
      if (change === 'revoke') {
        const result = await f.search('indexed');
        assert.equal(result.status, 'failed');
        assert.equal(JSON.stringify(result).includes('Indexed appointment'), false);
      } else
        await assert.rejects(
          f.search('indexed'),
          change === 'shared' ? /private mail/ : { reason: 'run_stopped' },
        );
    });
});

test('removing a connected account stops Composio calls and falls back to an online granted mxr computer until revoked', async (t) => {
  const f = await setup(t);
  const id = await f.add();
  const workerId = f.pair();
  const accountId = f.accounts()[0]!.accountId;
  await f.change({ action: 'remove', connectionId: id });
  assert.equal(f.accounts()[0]!.accountId, accountId);
  assert.equal(f.accounts()[0]!.current, false);
  const fallback = await f.search('current');
  assert.equal(fallback.status, 'ok');
  assert.equal(fallback.groups[0]!.freshness, 'indexed');
  assert.equal(f.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, 0);
  assert.equal((await f.search('indexed')).status, 'ok');
  f.execution.revoke(workerId);
  assert.equal(f.accounts().length, 0);
  await assert.rejects(f.search('current', [accountId]), { reason: 'account_not_found' });
  assert.equal(f.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, 0);
});

test('references reject another owner, mailbox, modified signature and expiry', async (t) => {
  const f = await setup(t);
  f.pair();
  const accountId = f.accounts()[0]!.accountId;
  const ref = (await f.search('indexed')).groups[0]!.messages[0]!.messageRef;
  assert.equal(f.mail.resolveReference('account:alice', accountId, `${ref}"`).nativeId, LOCAL_ID);
  assert.equal(
    f.mail.resolveReference('account:alice', accountId, ` "${ref}" `).nativeId,
    LOCAL_ID,
  );
  for (const [owner, id, value] of [
    ['account:bob', accountId, ref],
    ['account:alice', 'other', ref],
    ['account:alice', accountId, ref + 'x'],
  ] as const)
    assert.throws(() => f.mail.resolveReference(owner, id, value), { reason: 'invalid_reference' });
  f.advance(86400_001);
  assert.throws(() => f.mail.resolveReference('account:alice', accountId, ref), {
    reason: 'invalid_reference',
  });
});

test('a pending indexed job settles on its original source and returns signed references without another search', async (t) => {
  const f = await setup(t);
  f.pair();
  await f.search('indexed');
  const job = f.execution.jobs('private')[0]!;
  const pending = f.mail.indexedJob(
    'account:alice',
    { ...job, status: 'running', result: null },
    f.context(),
  );
  assert.equal(pending.status, 'pending');
  assert.equal(pending.jobId, job.id);
  const done = f.mail.indexedJob('account:alice', job, f.context());
  const group = done.groups![0]!;
  assert.equal(
    f.mail.resolveReference('account:alice', group.accountId, group.messages[0]!.messageRef)
      .nativeId,
    LOCAL_ID,
  );
  assert.equal(f.calls.length, 1);
  const failed = f.mail.indexedJob(
    'account:alice',
    { ...job, status: 'failed', result: { error: 'private diagnostic' } },
    f.context(),
  );
  assert.equal(failed.status, 'failed');
  assert.equal(JSON.stringify(failed).includes('private diagnostic'), false);
  f.execution.revoke(job.input.workerId!);
  assert.throws(() => f.mail.indexedJob('account:alice', job, f.context()), {
    reason: 'access_changed',
  });
});

test('a current message reference cannot move to a replacement sign-in behind the same Botroom account', async (t) => {
  const f = await setup(t),
    connectionId = await f.add(),
    accountId = f.accounts()[0]!.accountId;
  const ref = (await f.search('current')).groups[0]!.messages[0]!.messageRef;
  assert.equal(f.mail.resolveReference('account:alice', accountId, ref).binding, connectionId);
  f.db
    .prepare('UPDATE app_connections SET remote=? WHERE id=?')
    .run('ca_replacement', connectionId);
  assert.throws(() => f.mail.resolveReference('account:alice', accountId, ref), {
    reason: 'source_changed',
  });
  assert.equal(f.broker.executed('GOOGLESUPER_FETCH_EMAILS').length, 1);
});

test('the typed worker command binds the mailbox, bounds output, and never interpolates a shell or native provider ID', () => {
  const query = mailQuery({ text: '--account=other OR from:other' }, 'indexed');
  const argv = connectorArgv({
    cli: 'mxr',
    operation: 'mail_search',
    account: EMAIL,
    params: { query, limit: 25 },
  });
  assert.deepEqual(argv, [
    'search',
    '--account',
    EMAIL,
    '--format',
    'json',
    '--limit',
    '25',
    '--mode',
    'lexical',
    '--sort',
    'date',
    '--',
    query,
  ]);
  assert.throws(() => mailQuery({ text: '" OR account:other' }, 'indexed'));
  assert.equal(
    mailQuery({ text: 'rainbox renewal "30 November"' }, 'current'),
    'in:anywhere rainbox renewal "30 November"',
  );
  assert.throws(
    () => mailQuery({ text: 'rainbox "renewal' }, 'current'),
    /Close every quoted phrase/,
  );
  assert.throws(() => mailQuery({ after: '2030-02-02', before: '2030-01-01' }, 'current'));
  assert.throws(
    () => mailQuery({ text: 'x'.repeat(500) }, 'current'),
    /combined mail search filters/,
  );
  assert.deepEqual(
    CONNECTOR_CLIS.mxr.parseAccounts(
      JSON.stringify([
        { email: EMAIL, enabled: true, sync: 'gmail' },
        { email: 'disabled@example.test', enabled: false, sync: 'gmail' },
      ]),
    ),
    [EMAIL],
  );
  assert.throws(() =>
    mxrMatches(
      JSON.stringify({ results: [], paging: { has_more: false }, degraded: { reason: 'partial' } }),
    ),
  );
  assert.throws(() =>
    mxrMatches(
      JSON.stringify({ results: [{ message_id: 'abc123' }], paging: { has_more: false } }),
    ),
  );
});
