import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../../server/store/index.ts';
import { Policy } from '../../server/policy/index.ts';
import { ComputerAccess } from '../../server/computers/index.ts';
import { isMxrReadOnlyArgs, mxrComposeSendTarget } from '../../server/computers/mxr-commands.ts';
import { ApplicationFailure } from '../../server/access/index.ts';
import { AppConnections, Mail } from '../../server/connectors/index.ts';
import {
  mxrComposeCommand,
  mxrReadCommand,
  parseMxrCatOutput,
  rankMailWorkers,
} from '../../server/connectors/managed/mxr-fallback.ts';
import { createMailFallback } from '../../server/runtime/wire/mail-fallback.ts';
import type { MailFallbackAccount } from '../../server/connectors/index.ts';
import type { AppBroker } from '../../server/connectors/managed/composio.ts';

const OWN_EMAIL = 'bk@bhekani.com';
const MSG_UUID = '11111111-1111-4111-8111-111111111111';

function createPolicyHarness(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-mxr-policy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(join(dir, 'botroom.sqlite'));
  t.after(() => store.close());
  const policy = new Policy(store);
  const computers = new ComputerAccess(store.db);
  store.db.exec(`CREATE TABLE IF NOT EXISTS execution_workers (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
  )`);
  store.db.exec(`CREATE TABLE IF NOT EXISTS execution_jobs (
    id TEXT PRIMARY KEY, chatId TEXT, botId TEXT, workItem TEXT, status TEXT, dispatchedAt INTEGER, input TEXT
  )`);
  store.db
    .prepare('INSERT INTO execution_workers (id, name, revoked) VALUES (?,?,0)')
    .run('worker-mac', 'Hume MacBook');
  computers.set('worker-mac', 'full', 'owner');
  policy.computers = computers;
  policy.ownAddresses = () => [OWN_EMAIL];
  policy.owns = () => true;
  const bot = store.createBot({
    name: 'PA',
    instructions: 'Personal assistant',
    provider: 'openai',
    model: 'gpt-6.2-sol',
  });
  const chat = store.addChat(randomUUID(), bot.id, 'PA');
  const runShell = (
    command: string,
    options: { untrusted?: number; confidentiality?: 'public' | 'private' | 'secret' } = {},
  ) =>
    policy.authorizeJob({
      id: randomUUID(),
      chatId: chat.id,
      botId: bot.id,
      requester: 'owner',
      deadline: Date.now() + 60_000,
      principals: JSON.stringify([bot.id]),
      untrusted: options.untrusted ?? 0,
      labels: JSON.stringify({
        integrity: options.untrusted ? 'untrusted' : 'trusted',
        confidentiality: options.confidentiality ?? (options.untrusted ? 'private' : 'public'),
        sources: options.untrusted ? [{ kind: 'mail' }] : [],
      }),
      input: {
        kind: 'shell',
        workerId: 'worker-mac',
        command,
        workspaceId: '~',
      },
    });
  return { store, policy, bot, chat, runShell };
}

test('mxr command classification allows reads, exposes compose recipients, and blocks mutations', () => {
  for (const args of [
    ['search', 'invoice', '--format', 'json'],
    ['cat', MSG_UUID, '--format', 'json'],
    ['thread', MSG_UUID],
    ['now'],
    ['status'],
    ['accounts', '--format', 'json'],
    ['accounts', 'addresses'],
    ['drafts'],
    ['drafts', 'list'],
    ['records', 'subscriptions', '--format', 'json'],
    ['desk'],
    ['todos', 'list'],
    ['sync'],
    ['--local-read', 'status'],
  ]) {
    assert.equal(isMxrReadOnlyArgs(args), true, args.join(' '));
  }
  for (const args of [
    ['read', '42'],
    ['unread', '42'],
    ['archive', '42'],
    ['trash', '42'],
    ['send', 'draft-1'],
    ['reply', '42'],
    ['forward', '42'],
    ['compose', '--to', OWN_EMAIL, '--subject', 'Hi', '--body', 'Hello', '--yes'],
    ['drafts', 'delete', 'draft-1'],
    ['accounts', 'remove', OWN_EMAIL],
    ['desk', 'done', '1'],
    ['records', 'dismiss', '1'],
    ['profile', '--rebuild'],
  ]) {
    assert.equal(isMxrReadOnlyArgs(args), false, args.join(' '));
  }
  assert.deepEqual(
    mxrComposeSendTarget([
      'mxr',
      'compose',
      '--to',
      'BK@Bhekani.com',
      '--cc',
      'a@example.com, b@example.com',
      '--subject',
      'Brief',
      '--body',
      'Hi',
      '--yes',
    ]),
    {
      sink: 'net.send',
      dataClass: 'private',
      recipients: ['a@example.com', 'b@example.com', 'bk@bhekani.com'],
    },
  );
  assert.equal(
    mxrComposeSendTarget(['mxr', 'compose', '--to', OWN_EMAIL, '--attach', '/etc/passwd', '--yes']),
    null,
  );
  assert.equal(
    mxrComposeSendTarget(['mxr', 'compose', '--to', OWN_EMAIL, '--html-stdin', '--yes']),
    null,
  );
  assert.equal(mxrComposeSendTarget(['mxr', 'compose', '--to', 'not-an-email', '--yes']), null);
});

test('authorizeShell allows mxr reads and self-sends without cards while gating external sends and mutations', (t) => {
  const { runShell } = createPolicyHarness(t);
  for (const command of [
    `mxr search --account ${OWN_EMAIL} --format json "receipt"`,
    `mxr cat --account ${OWN_EMAIL} --format json -- ${MSG_UUID}`,
    'mxr now --format json',
    'mxr status',
    'mxr accounts --format json',
    'mxr drafts list --format json',
    'mxr records subscriptions --format json',
  ]) {
    const decision = runShell(command, { untrusted: 1, confidentiality: 'private' });
    assert.equal(decision.decision, 'allow', `${command}: ${decision.reason}`);
  }
  const selfSend = runShell(
    `mxr compose --to ${OWN_EMAIL} --subject "Morning brief" --body "All clear" --yes`,
    { untrusted: 1, confidentiality: 'private' },
  );
  assert.equal(selfSend.decision, 'allow', selfSend.reason ?? '');

  const secretSelfSend = runShell(
    `mxr compose --to ${OWN_EMAIL} --subject "Secret" --body "Token" --yes`,
    { untrusted: 1, confidentiality: 'secret' },
  );
  assert.notEqual(secretSelfSend.decision, 'allow');

  const externalSend = runShell(
    'mxr compose --to external@example.com --subject "Hello" --body "Checking in" --yes',
    { untrusted: 0, confidentiality: 'public' },
  );
  assert.equal(externalSend.decision, 'ask');

  const mixedSend = runShell(
    `mxr compose --to ${OWN_EMAIL} --cc external@example.com --subject "Hello" --body "Hi" --yes`,
    { untrusted: 0, confidentiality: 'public' },
  );
  assert.equal(mixedSend.decision, 'ask');

  const storedDraftSend = runShell('mxr send 01JDRAFT7Q');
  assert.equal(storedDraftSend.decision, 'deny');

  for (const mutation of ['mxr read 42', 'mxr unread 42', 'mxr archive 42', 'mxr trash 42']) {
    const decision = runShell(mutation, { untrusted: 0, confidentiality: 'public' });
    assert.equal(decision.decision, 'ask', mutation);
  }
});

test('Mail falls back to mxr for search and opens mxr messages via localRead when Composio is unavailable or failing', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let brokerFails = false;
  const broker: AppBroker = {
    link: async () => ({
      remote: 'ca_1',
      url: 'https://example.test/auth',
      expiresAt: Date.now() + 60_000,
    }),
    status: async () => 'ready',
    googleGrant: async () => ({ email: OWN_EMAIL, access: ['gmail_read', 'gmail_send'] }),
    execute: async () => {
      if (brokerFails)
        throw new ApplicationFailure(
          'operation_denied',
          'Composio is temporarily unavailable.',
          'not_accepted',
          'provider_unavailable',
        );
      return { messages: [] };
    },
    send: async () => ({ sent: true }),
    remove: async () => {},
    usage: async () => 0,
  };
  const apps = new AppConnections({
    db,
    key: 'test-key',
    broker: null,
    assertPrivate: () => {},
    lock: (_k, work) => work(),
  });
  const localReads: string[] = [];
  const mail = new Mail({
    key: 'test-mail-key',
    apps,
    workers: () => [
      {
        id: 'worker-mac',
        account: 'owner',
        online: true,
        access: 'full',
        botIds: ['*'],
        capabilities: ['tool:mxr', 'exec:general'],
        inventory: { connectors: { mxr: { accounts: [OWN_EMAIL] } } },
      },
    ],
    assertPrivate: () => {},
    localSearch: async () => ({
      output: JSON.stringify({
        results: [
          {
            message_id: MSG_UUID,
            subject: 'Invoice paid',
            from: 'billing@example.com',
            date: '2026-12-16T08:00:00Z',
          },
        ],
        paging: { has_more: false },
      }),
    }),
    localRead: async (route, messageId) => {
      localReads.push(`${route.account}:${messageId}`);
      return {
        output: JSON.stringify({
          message_id: messageId,
          text_plain: 'Your invoice has been paid in full.',
          text_html: null,
          attachments: [],
          fetched_at: '2026-12-16T08:01:00Z',
          metadata: { reply_to: 'support@example.com' },
        }),
      };
    },
  });
  const ctx = () => ({
    botIds: ['bot-pa'],
    chatId: 'chat-1',
    taskId: randomUUID(),
    active: () => true,
  });
  const accounts = mail.accounts('owner', ctx()).accounts;
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0]!.current, false);
  assert.equal(accounts[0]!.indexed, true);

  const searched = await mail.search(
    'owner',
    {
      accountIds: [accounts[0]!.accountId],
      freshness: 'current',
      query: { text: 'invoice "paid"' },
    },
    ctx(),
  );
  assert.equal(searched.status, 'ok');
  const group = searched.groups[0] as {
    freshness: string;
    fallbackFrom?: string;
    route?: string;
    messages: { messageRef: string; subject: string }[];
  };
  assert.equal(group.freshness, 'indexed');
  assert.equal(group.fallbackFrom, 'current');
  assert.equal(group.route, 'mxr');
  assert.equal(group.messages[0]!.subject, 'Invoice paid');
  const refPayload = Buffer.from(
    group.messages[0]!.messageRef.split('.')[0]!,
    'base64url',
  ).toString('utf8');
  assert.equal(
    refPayload.includes(OWN_EMAIL),
    false,
    'messageRef must omit raw mailbox email so vault secret redaction cannot corrupt it',
  );
  assert.equal(
    group.messages[0]!.messageRef.includes(Buffer.from(OWN_EMAIL).toString('base64url')),
    false,
  );

  const opened = await mail.read(
    'owner',
    {
      accountId: accounts[0]!.accountId,
      messageRef: group.messages[0]!.messageRef,
    },
    ctx(),
  );
  assert.equal(opened.status, 'ok');
  assert.equal((opened as { route?: string }).route, 'mxr');
  assert.equal((opened as { email?: string }).email, OWN_EMAIL);
  assert.deepEqual(localReads, [`${OWN_EMAIL}:${MSG_UUID}`]);

  const legacyRef = (
    mail as unknown as { reference: (payload: Record<string, unknown>) => string }
  ).reference({
    owner: 'owner',
    accountId: accounts[0]!.accountId,
    email: OWN_EMAIL,
    source: 'indexed',
    binding: 'worker-mac',
    nativeId: MSG_UUID,
    expiresAt: Date.now() + 60_000,
  });
  const openedLegacy = await mail.read(
    'owner',
    { accountId: accounts[0]!.accountId, messageRef: legacyRef },
    ctx(),
  );
  assert.equal(openedLegacy.status, 'ok');
  assert.equal((openedLegacy as { email?: string }).email, OWN_EMAIL);

  const appsWithBroker = new AppConnections({
    db: new DatabaseSync(':memory:'),
    key: 'test-key-2',
    broker,
    assertPrivate: () => {},
    lock: (_k, work) => work(),
  });
  appsWithBroker['options'].db
    .prepare(
      "INSERT INTO app_connections (id,owner,toolkit,remote,identity,label,state,pendingRemote,linkExpiresAt,googleAccess,createdAt,updatedAt,pendingGoogleServices) VALUES (?,?,?,?,?,?,'ready',NULL,NULL,'gmail_read',1,1,NULL)",
    )
    .run('conn-1', 'owner', 'googlesuper', 'ca_1', OWN_EMAIL, OWN_EMAIL);
  brokerFails = true;
  const mailWithFailingComposio = new Mail({
    key: 'test-mail-key',
    apps: appsWithBroker,
    workers: () => [
      {
        id: 'worker-mac',
        account: 'owner',
        online: true,
        access: 'full',
        botIds: ['*'],
        capabilities: ['tool:mxr', 'exec:general'],
        inventory: { connectors: { mxr: { accounts: [OWN_EMAIL] } } },
      },
    ],
    assertPrivate: () => {},
    localSearch: async () => ({
      output: JSON.stringify({
        results: [
          {
            message_id: MSG_UUID,
            subject: 'Fallback message',
            from: 'sender@example.com',
            date: '2026-12-16T09:00:00Z',
          },
        ],
        paging: { has_more: false },
      }),
    }),
  });
  const accs2 = mailWithFailingComposio.accounts('owner', ctx()).accounts;
  assert.equal(accs2[0]!.current, true);
  await assert.rejects(
    appsWithBroker.execute('owner', 'conn-1', 'GMAIL_FETCH_EMAILS', {}, ctx()),
    (err: unknown) => {
      assert.ok(err instanceof ApplicationFailure, String(err));
      return true;
    },
  );
  const searched2 = await mailWithFailingComposio.search(
    'owner',
    { accountIds: [accs2[0]!.accountId], freshness: 'current', query: { text: 'fallback' } },
    ctx(),
  );
  assert.equal(searched2.status, 'ok', JSON.stringify(searched2));
  assert.equal((searched2.groups[0] as { route?: string }).route, 'mxr');
});

test('AppConnections.write falls back to mxr for gmail_send and gmail_create_draft while preserving own-vs-external approval', async (t) => {
  const { store, policy, bot, chat } = createPolicyHarness(t);
  const sent: { email: string; draft: boolean; change: Record<string, unknown> }[] = [];
  const fallbackAccount: MailFallbackAccount = {
    email: OWN_EMAIL,
    label: OWN_EMAIL,
    workerId: 'worker-mac',
    computer: 'Hume MacBook',
  };
  const apps = new AppConnections({
    db: store.db,
    key: 'test-key',
    broker: null,
    assertPrivate: () => {},
    lock: (_k, work) => work(),
    authorizeWrite: (account, request, context) =>
      policy.decideToolCall({
        name: request.name,
        args: request.args,
        review: request.review,
        chatId: context.chatId,
        botId: context.botIds.at(-1)!,
        account,
        principals: context.botIds,
        rootRunId: context.rootRunId,
        trust: context.trust,
        requestKey: `write-${context.taskId}`,
        deadline: context.deadline,
      }),
    mailSendFallback: {
      accounts: () => [fallbackAccount],
      send: async (_owner, target, change, _context, options) => {
        sent.push({ email: target.email, draft: options.draft, change });
        return { sent: !options.draft, draft: options.draft };
      },
    },
  });
  const writeContext = (taskId: string) => ({
    botIds: [bot.id],
    chatId: chat.id,
    taskId,
    rootRunId: 'run-1',
    deadline: Date.now() + 60_000,
    trust: { labels: { integrity: 'untrusted', confidentiality: 'private' }, untrusted: true },
    active: () => true,
  });

  const ownResult = await apps.write(
    'owner',
    'gmail_send',
    { to: [OWN_EMAIL], subject: 'Morning brief', body: '<p>Ready</p>', isHtml: true },
    writeContext('t-own'),
  );
  assert.equal(ownResult?.status, 'done');
  assert.equal((ownResult as { route?: string }).route, 'mxr on Hume MacBook');
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.draft, false);

  const draftResult = await apps.write(
    'owner',
    'gmail_create_draft',
    { to: ['external@example.com'], subject: 'Draft', body: 'Draft text' },
    writeContext('t-draft'),
  );
  assert.equal(draftResult?.status, 'done');
  assert.equal(sent.length, 2);
  assert.equal(sent[1]!.draft, true);

  const extAsk = await apps.write(
    'owner',
    'gmail_send',
    { to: ['external@example.com'], subject: 'Hello', body: 'External body' },
    writeContext('t-ext-1'),
  );
  assert.equal(extAsk?.status, 'needs_owner_approval');
  const cardId = (extAsk as { cardId: string }).cardId;
  const card = policy.card(cardId)!;
  policy.decideCard({ id: cardId, fingerprint: card.fingerprint, decision: 'allow' });

  const extSent = await apps.write(
    'owner',
    'gmail_send',
    { to: ['external@example.com'], subject: 'Hello', body: 'External body' },
    writeContext('t-ext-2'),
  );
  assert.equal(extSent?.status, 'done');
  assert.equal((extSent as { route?: string }).route, 'mxr on Hume MacBook');
  assert.equal(sent.length, 3);
});

test('mxr fallback command builders quote safely and parse mxr cat output', () => {
  const readCmd = mxrReadCommand(OWN_EMAIL, MSG_UUID);
  assert.equal(readCmd, `mxr cat --account '${OWN_EMAIL}' --format json -- '${MSG_UUID}'`);
  assert.throws(() => mxrReadCommand('not-an-email', MSG_UUID));
  assert.throws(() => mxrReadCommand(OWN_EMAIL, 'not-a-uuid'));

  const htmlCmd = mxrComposeCommand({
    account: OWN_EMAIL,
    to: [OWN_EMAIL],
    subject: 'Evening brief',
    body: '<html><body><p>Hello</p></body></html>',
    isHtml: true,
  });
  assert.match(htmlCmd, /--html-stdin --yes --format json$/);

  const draftCmd = mxrComposeCommand({
    account: OWN_EMAIL,
    to: ['external@example.com'],
    subject: 'Draft',
    body: '- leading dash item',
    draft: true,
  });
  assert.match(draftCmd, /--body-stdin --draft --format json$/);

  const parsed = parseMxrCatOutput(
    JSON.stringify({
      message_id: MSG_UUID,
      text_plain: 'Hello',
      text_html: '<p>Hello</p>',
      attachments: [],
      fetched_at: '2026-12-16T10:00:00Z',
      metadata: { reply_to: 'reply@example.com' },
    }),
  );
  assert.equal(parsed.messageId, MSG_UUID);
  assert.equal(parsed.replyTo, 'reply@example.com');
});

test('mxr fallback prefers general-execution workers from inventory.capabilities over container-host-only workers', async (t) => {
  const { store, policy, bot, chat } = createPolicyHarness(t);
  const hostOnlyWorker = {
    id: '3c440c51-host-only',
    name: 'Hume bot computers',
    account: 'owner',
    online: true,
    revoked: 0,
    access: 'full',
    generalExecution: false,
    botIds: ['*'],
    capabilities: ['computer:host'],
    inventory: {
      capabilities: ['computer:host', 'tool:mxr'],
      connectors: { mxr: { accounts: [OWN_EMAIL] } },
    },
  };
  const macWorker = {
    id: 'da960409-macbook',
    name: 'Hume MacBook',
    account: 'owner',
    online: true,
    revoked: 0,
    access: 'full',
    generalExecution: true,
    botIds: ['*'],
    capabilities: ['tool:mxr', 'auth:mxr'],
    inventory: {
      capabilities: ['exec:general', 'tool:mxr'],
      connectors: { mxr: { accounts: [OWN_EMAIL] } },
    },
  };
  const ranked = rankMailWorkers([hostOnlyWorker, macWorker]);
  assert.equal(ranked[0]!.id, macWorker.id);

  const submitted: { workerId: string; command: string }[] = [];
  const fakeExecution = {
    workers: () => [hostOnlyWorker, macWorker],
    submit: (input: { workerId: string; command: string }) => {
      submitted.push({ workerId: input.workerId, command: input.command });
      return { id: 'job-read-1' };
    },
    wait: async () => ({
      status: 'completed',
      result: {
        exitCode: 0,
        output: JSON.stringify({
          message_id: MSG_UUID,
          text_plain: 'Read through Hume MacBook',
          text_html: null,
          attachments: [],
          fetched_at: '2026-12-16T12:00:00Z',
          metadata: {},
        }),
      },
    }),
  };
  const fallback = createMailFallback({
    store,
    policy,
    execution: fakeExecution as never,
    connectors: {} as never,
  });
  const sendAccounts = fallback.mailSendFallback.accounts('owner', {
    botIds: [bot.id],
    chatId: chat.id,
  });
  assert.deepEqual(
    sendAccounts.map((item) => ({ email: item.email, workerId: item.workerId })),
    [{ email: OWN_EMAIL, workerId: macWorker.id }],
  );

  const read = await fallback.localRead(
    { workerId: hostOnlyWorker.id, account: OWN_EMAIL },
    MSG_UUID,
    { botIds: [bot.id], chatId: chat.id, taskId: 'task-read-1' },
  );
  assert.equal(read.problem, undefined);
  assert.ok(read.output?.includes('Read through Hume MacBook'));
  assert.deepEqual(submitted, [
    {
      workerId: macWorker.id,
      command: `mxr cat --account '${OWN_EMAIL}' --format json -- '${MSG_UUID}'`,
    },
  ]);
});
