import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Privacy } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { createPages } from '../../server/pages/pages.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StandingActions } from '../../server/work/index.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { HttpRuntime } from '../../server/entry/index.ts';
import type { WorkerMessage } from '../../server/execution/index.ts';
import type { Access } from '../../server/access/index.ts';

const READ = "curl -q --noproxy '*' -sS https://api.example.com/items";
const MAIL = {
  integrity: 'untrusted',
  confidentiality: 'private',
  sources: [{ kind: 'mail', id: 'mail-1', name: 'Mail', at: 1 }],
};
class Socket extends EventEmitter {
  declare readyState: number;
  constructor() {
    super();
    this.readyState = 1;
  }
  send() {}
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

async function fixture(t: TestContext) {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  const policy = new Policy(store, { changed: () => execution.tick() });
  execution.policy = policy;
  policy.computers = execution.access;
  const ownerBot = store.createBot({
    name: 'Owner bot',
    instructions: 'Read',
    provider: 'fake',
    model: 'fake',
  });
  const memberBot = store.createBot({
    name: 'Member bot',
    instructions: 'Read',
    provider: 'fake',
    model: 'fake',
  });
  store.addChat('owner-chat', ownerBot.id, 'Owner chat');
  const privacy = new Privacy(store);
  privacy.recordBot(ownerBot.id, 'owner');
  privacy.recordBot(memberBot.id, 'account:member');
  privacy.recordChat('owner-chat', 'owner');
  policy.owns = (account, botId) => privacy.ownsBot(account, botId!);
  const { code } = execution.createEnrollment({
    capabilities: [],
    botIds: ['*'],
    access: 'full',
    account: 'owner',
  });
  const worker = execution.enroll({ code, name: 'Mac' });
  execution.attach(worker.workerId, new Socket());
  execution.receive(
    worker.workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities: ['exec:general'],
        platform: 'darwin',
        resources: { freeMemory: 1, cpuLoad: 0 },
      },
    }),
  );
  const access = fake<Access>({
    identity: async (headers) => {
      const member = (headers as Record<string, string>)['x-test-account'] === 'member';
      return {
        accountId: member ? 'member' : 'owner',
        context: member ? 'member' : 'owner',
        owner: !member,
      };
    },
  });
  const pages = createPages({
    db: store.db,
    directory: join(tmpdir(), `botroom-trust-pages-${randomUUID()}`),
    appOrigin: 'http://127.0.0.1',
    pagesHost: 'pages.test',
  });
  const runtime = fake<HttpRuntime>({
    store,
    execution,
    policy,
    privacy,
    pages,
    standing: { actions: new StandingActions(store.db) },
    pagesConfig: { host: 'pages.test', appOrigin: 'http://127.0.0.1' },
    chatOperationReferences: {},
    requestDispatches: {},
    inputEvidence: {} as HttpRuntime['inputEvidence'],
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    execution.close();
    store.close();
  });
  const answer = async (response: Response) => {
    const json = await response.json();
    return {
      status: response.status,
      body: response.ok ? json.data : { error: json.error?.message, code: json.error?.code },
    };
  };
  const get = async (account = 'owner', path = '/api/v1/trust') =>
    answer(
      await fetch(`${origin}${path}`, {
        headers: { 'x-test-account': account === 'owner' ? 'owner' : 'member' },
      }),
    );
  const post = async (path: string, input: unknown, account = 'owner') =>
    answer(
      await fetch(`${origin}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-account': account === 'owner' ? 'owner' : 'member',
        },
        body: JSON.stringify(input),
      }),
    );
  const grantBody = (botId: string, extra = {}) => ({
    botId,
    sink: 'net.read',
    scope: { hosts: ['api.example.com'], methods: ['GET', 'HEAD'] },
    dataClass: 'private',
    expiresAt: Date.now() + 60_000,
    ...extra,
  });
  const shell = () =>
    execution.job(
      execution.submit(
        { kind: 'shell', command: READ, workerId: worker.workerId },
        {
          botId: ownerBot.id,
          chatId: 'owner-chat',
          requestId: randomUUID(),
          account: 'owner',
          untrusted: true,
          labels: MAIL,
        },
      ).id,
    )!;
  return {
    store,
    execution,
    policy,
    privacy,
    pages,
    ownerBot,
    memberBot,
    get,
    post,
    grantBody,
    shell,
  };
}

test('an account takes back its own grant for every bot, and no other account can', async (t) => {
  const h = await fixture(t);
  const grant = (account: string) =>
    h.policy.grantCapability({ ...h.grantBody('*'), account, createdBy: account } as Parameters<
      typeof h.policy.grantCapability
    >[0])!.id;
  const mine = grant('owner');
  const theirs = grant('account:member');
  const revoke = (id: string, account?: string) =>
    h.post(`/api/v1/trust/capabilities/${id}/revoke`, {}, account);
  assert.equal((await revoke(mine, 'member')).status, 403);
  assert.equal((await revoke(theirs)).status, 403);
  assert.equal(h.policy.authorizeJob(h.shell()).decision, 'allow');
  assert.equal((await revoke(mine)).status, 200);
  assert.notEqual(h.policy.authorizeJob(h.shell()).decision, 'allow');
  assert.equal((await revoke(theirs, 'member')).status, 200);
});

test('capability use writes metadata-only usage and egress rows, the bot status counts what was read, and both stay inside the account', async (t) => {
  const h = await fixture(t);
  const granted = (await h.post('/api/v1/trust/capabilities', h.grantBody(h.ownerBot.id))).body
    .capability;
  const job = h.shell();
  const authorization = h.policy.authorizeJob(job) as {
    decision: string;
    capabilityId?: string | null;
  };
  assert.equal(authorization.decision, 'allow');
  assert.equal(authorization.capabilityId, granted.id);
  const usage = h.store.db
    .prepare('SELECT * FROM capability_usage WHERE capabilityId=?')
    .all(granted.id) as { jobId: string; host: string; method: string; decision: string }[];
  const egress = h.store.db
    .prepare('SELECT * FROM egress_audit WHERE capabilityId=?')
    .all(granted.id) as { botId: string; chatId: string; capabilityId: string }[];
  assert.equal(usage.length, 1);
  assert.equal(egress.length, 1);
  assert.equal(usage[0]!.jobId, job.id);
  assert.equal(usage[0]!.host, 'api.example.com');
  assert.equal(usage[0]!.method, 'GET');
  assert.equal(usage[0]!.decision, 'allowed');
  assert.equal(egress[0]!.botId, h.ownerBot.id);
  assert.equal(egress[0]!.chatId, 'owner-chat');
  assert.equal(egress[0]!.capabilityId, granted.id);
  assert.equal(JSON.stringify({ usage, egress }).includes(job.input.command!), false);
  assert.ok(
    Number.isFinite(
      (
        h.store.db.prepare('SELECT lastUsedAt FROM capabilities WHERE id=?').get(granted.id) as {
          lastUsedAt: number | null;
        }
      ).lastUsedAt,
    ),
  );
  const view = (await h.get()).body;
  assert.ok(
    view.audit.some(
      (row: { kind: string; text?: string; dataClass?: string }) =>
        row.kind === 'egress' &&
        row.text === 'Read from api.example.com' &&
        row.dataClass === 'private',
    ),
  );
  assert.ok(
    view.audit.some(
      (row: { kind: string; command?: unknown }) =>
        row.kind === 'command' && typeof row.command === 'string',
    ),
  );
  assert.deepEqual(view.status, [
    {
      botId: h.ownerBot.id,
      botName: 'Owner bot',
      privateData: { reads: 0, lastAt: null },
      untrustedContent: { reads: 0, lastAt: null },
      egress: [
        {
          id: granted.id,
          sink: 'net.read',
          accountWide: false,
          destination: 'api.example.com',
          expiresAt: granted.expiresAt,
        },
      ],
    },
  ]);
  const foreign = (await h.get('member')).body;
  assert.deepEqual(foreign.audit, []);
  assert.deepEqual(
    foreign.status.map((row: { botId: string }) => row.botId),
    [h.memberBot.id],
    'a member sees only their own bot',
  );
  assert.deepEqual(foreign.status[0].egress, []);
  const run = h.store.beginRun('owner-chat', randomUUID())!;
  h.store.markLabels(run.rootRunId, {
    integrity: 'untrusted',
    confidentiality: 'private',
    sources: [{ kind: 'mail', id: 'm1', name: 'Mail', at: 5 }],
  });
  const marked = h.execution.job(
    h.execution.submit(
      {
        kind: 'shell',
        command: READ.replace('api.example.com', 'other.example.com'),
        workerId: h.execution.workers()[0]!.id,
      },
      {
        botId: h.ownerBot.id,
        chatId: 'owner-chat',
        requestId: randomUUID(),
        account: 'owner',
        untrusted: true,
        labels: h.store.readLabels(run.rootRunId),
      },
    ).id,
  )!;
  assert.equal(marked.status, 'waiting_approval');
  const after = (await h.get()).body;
  const status = after.status.find((row: { botId: string }) => row.botId === h.ownerBot.id);
  assert.equal(status.privateData.reads, 1);
  assert.equal(status.untrustedContent.reads, 1);
  assert.ok(status.privateData.lastAt > 0);
  assert.deepEqual(
    after.audit.find((entry: { jobId?: string }) => entry.jobId === marked.id)?.sources,
    [{ kind: 'mail', id: 'm1', name: 'Mail', at: 5 }],
  );
});

test('trust.computers reports each own computer’s boundary, and another account sees none', async (t) => {
  const h = await fixture(t);
  const status = (await h.get('owner', '/api/v1/trust/computers')).body;
  assert.deepEqual(
    status.computers.map((row: { name: string; boundaries: string[] }) => ({
      name: row.name,
      boundaries: row.boundaries,
    })),
    [{ name: 'Mac', boundaries: ['approval-only'] }],
  );
  assert.equal(status.computers[0].verifiedAt, null, 'a computer never checked says so');
  const mac = h.execution.workers()[0]!;
  h.execution.receive(mac.id, {
    type: 'heartbeat',
    version: 1,
    inventory: {
      capabilities: mac.inventory.capabilities,
      boundary: { directSocket: 'open', checkedAt: 1_700_000_000_000 },
    },
  } as never);
  assert.equal(
    (await h.get('owner', '/api/v1/trust/computers')).body.computers[0].verifiedAt,
    1_700_000_000_000,
    'the boundary check’s time is the row’s verified time',
  );
  assert.deepEqual((await h.get('member', '/api/v1/trust/computers')).body.computers, []);
});

test('trust.read lists who published, widened and deleted a page, for the account that owns it and no one else', async (t) => {
  const h = await fixture(t);
  const page = await h.pages.publish({
    account: 'owner',
    botId: h.ownerBot.id,
    chatId: 'owner-chat',
    marked: false,
    title: 'Report',
    html: '<p>private figures</p>',
  });
  h.pages.setVisibility('owner', page.id, 'household');
  await h.pages.delete('owner', page.id);
  const rows = (await h.get()).body.pageAudit;
  assert.deepEqual(
    rows
      .map(
        (row: {
          kind: string;
          event: string;
          detail: string | null;
          actor: string;
          botId: string;
        }) => [row.kind, row.event, row.detail, row.actor, row.botId],
      )
      .reverse(),
    [
      ['page', 'publish', 'scripts on', 'bot', h.ownerBot.id],
      ['page', 'visibility', 'household', 'person', h.ownerBot.id],
      ['page', 'delete', null, 'person', h.ownerBot.id],
    ],
  );
  assert.ok(!JSON.stringify(rows).includes('private figures'), 'the audit holds no page content');
  assert.deepEqual((await h.get('member')).body.pageAudit, []);
});
