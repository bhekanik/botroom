import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Privacy } from '../../server/access/index.ts';
import { CLEAN_LABEL } from '../../server/trust/trust.ts';
import type { TestContext } from 'node:test';
import { fake } from '../support/fake.ts';
import type { Job, WorkerMessage } from '../../server/execution/index.ts';
import type { CapabilityGrant, PolicyCard } from '../../server/policy/index.ts';

const READ = "curl -q --noproxy '*' -sS https://api.example.com/items";
const OTHER_READ = READ.replace('api.example.com', 'other.example.com');
const MAIL = {
  integrity: 'untrusted',
  confidentiality: 'private',
  sources: [{ kind: 'mail', id: 'mail-1', name: 'Mail', at: 1 }],
};

class Socket extends EventEmitter {
  declare readyState: number;
  declare frames: unknown[];
  constructor() {
    super();
    this.readyState = 1;
    this.frames = [];
  }
  send(text: string) {
    this.frames.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

function harness(t: TestContext) {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  const policy = new Policy(store, { changed: () => execution.tick() });
  execution.policy = policy;
  policy.computers = execution.access;
  const bot = store.createBot({
    name: 'Reader',
    instructions: 'Read',
    provider: 'fake',
    model: 'fake',
  });
  store.addChat('chat', bot.id, 'Read');
  const privacy = new Privacy(store);
  privacy.recordBot(bot.id, 'owner');
  privacy.recordChat('chat', 'owner');
  policy.owns = (account, botId) => privacy.ownsBot(account, botId!);
  const { code } = execution.createEnrollment({
    capabilities: [],
    botIds: ['*'],
    access: 'full',
    account: 'owner',
  });
  const identity = execution.enroll({ code, name: 'Mac' });
  const socket = new Socket();
  execution.attach(identity.workerId, socket);
  execution.receive(
    identity.workerId,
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
  t.after(() => {
    execution.close();
    store.close();
  });
  const shell = (command = READ, untrusted = true) =>
    execution.job(
      execution.submit(
        { kind: 'shell', command, workerId: identity.workerId },
        {
          botId: bot.id,
          chatId: 'chat',
          requestId: randomUUID(),
          account: 'owner',
          untrusted,
          labels: untrusted ? MAIL : CLEAN_LABEL,
        },
      ).id,
    )!;
  const card = (job: Job) => policy.cards(job.chatId).find((row) => row.payload.jobId === job.id)!;
  const grant = (extra: Partial<CapabilityGrant> = {}) =>
    policy.grantCapability({
      account: 'owner',
      botId: bot.id,
      sink: 'net.read',
      scope: { hosts: ['api.example.com'], methods: ['GET', 'HEAD'] },
      dataClass: 'private',
      expiresAt: Date.now() + 60_000,
      createdBy: 'owner',
      ...extra,
    });
  const grantCard = (review: PolicyCard, extra = {}, account = 'owner') =>
    policy.decideCard(
      {
        id: review.id,
        fingerprint: review.fingerprint,
        decision: 'allow',
        grant: true,
        expiry: review.payload.capabilityOffer?.expiry,
        ...extra,
      },
      account,
    );
  const finish = (job: Job) =>
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'complete',
        jobId: job.id,
        generation: job.generation,
        status: 'completed',
        result: { exitCode: 0 },
      }),
    );
  return { store, execution, policy, privacy, bot, shell, card, grant, grantCard, finish };
}

const DAY = 24 * 60 * 60 * 1000;

test('a card grant lasts the expiry chosen from its offer, not the job deadline; no expiry or an unoffered one grants nothing (D-482)', (t) => {
  const h = harness(t);
  const first = h.shell();
  const review = h.card(first);
  assert.throws(
    () =>
      h.policy.decideCard(
        { id: review.id, fingerprint: review.fingerprint, decision: 'allow', grant: true },
        'owner',
      ),
    (error: Error & { apiCode?: string }) => error.apiCode === 'expiry_required',
  );
  assert.throws(() => h.grantCard(review, { expiry: '365d' }), /expiry/);
  assert.equal(h.policy.capabilitiesFor('owner', h.bot.id).length, 0);
  assert.equal(h.policy.card(review.id)!.status, 'pending', 'the card can still be answered');
  assert.equal(review.payload.capabilityOffer!.expiry, '90d', 'a read offers 90 days first');
  const before = Date.now();
  h.grantCard(review, { expiry: '90d' });
  const [capability] = h.policy.capabilitiesFor('owner', h.bot.id);
  assert.ok(capability!.expiresAt! > first.deadline + 80 * DAY, 'not the job deadline');
  assert.ok(Math.abs(capability!.expiresAt! - (before + 90 * DAY)) < 5_000);
  assert.equal(h.policy.card(review.id)!.payload.grantedExpiresAt, capability!.expiresAt);
  assert.equal(
    h.execution.job(first.id)!.capabilityId,
    capability!.id,
    'the grant is the job’s authority too',
  );
  h.finish(first);

  const other = h.card(h.shell(OTHER_READ));
  assert.deepEqual(other.payload.capabilityOffer!.expiries, ['30d', '90d', 'none']);
  h.grantCard(other, { expiry: 'none' });
  const standing = h.policy
    .capabilitiesFor('owner', h.bot.id)
    .find((row) => row.scope.hosts![0] === 'other.example.com');
  assert.equal(standing!.expiresAt, null, 'until-revoked private read grant has no expiry');
});

test('a direct grant allows until-revoked (null) for reads and sends, while capping finite expiries at 90 days', (t) => {
  const h = harness(t);
  assert.throws(() => h.grant({ expiresAt: Date.now() + 120 * DAY }), /at most 90 days/);
  assert.equal(h.grant({ expiresAt: null }).expiresAt, null);
  assert.equal(h.grant({ expiresAt: null, dataClass: 'public' }).expiresAt, null);
  const sendCap = h.policy.grantCapability({
    account: 'owner',
    botId: h.bot.id,
    sink: 'net.send',
    scope: { recipients: ['sam@example.com'] },
    dataClass: 'private',
    expiresAt: null,
    createdBy: 'owner',
  });
  assert.equal(sendCap.expiresAt, null);
  assert.equal(h.store.db.prepare('SELECT COUNT(*) AS n FROM capabilities').get()!.n, 3);
});

test('Grant with "All my bots" saves one account-wide capability for the granting account only (D-475)', (t) => {
  const h = harness(t);
  const review = h.card(h.shell());
  h.grantCard(review, { scope: 'account' });
  const capabilities = h.policy.capabilitiesFor('owner');
  assert.equal(capabilities.length, 1);
  assert.equal(capabilities[0]!.botId, '*');
  assert.deepEqual(capabilities[0]!.scope, {
    hosts: ['api.example.com'],
    methods: ['GET', 'HEAD'],
  });
  assert.equal(h.policy.rules().length, 0, 'a grant is never also a rule');
  const second = h.store.createBot({
    name: 'Second reader',
    instructions: 'Read',
    provider: 'fake',
    model: 'fake',
  });
  h.privacy.recordBot(second.id, 'owner');
  h.store.addChat('second-chat', second.id, 'Read');
  h.privacy.recordChat('second-chat', 'owner');
  const other = h.execution.job(
    h.execution.submit(
      { kind: 'shell', command: READ, workerId: h.execution.workers()[0]!.id },
      {
        botId: second.id,
        chatId: 'second-chat',
        requestId: randomUUID(),
        account: 'owner',
        untrusted: true,
        labels: MAIL,
        authorizingBotIds: [second.id],
      },
    ).id,
  )!;
  assert.equal(h.policy.authorizeJob(other).decision, 'allow');
  assert.equal(
    (h.policy.authorizeJob(other) as { capabilityId?: string }).capabilityId,
    capabilities[0]!.id,
  );
  assert.deepEqual(h.policy.capabilitiesFor('account:member'), []);
});

test('a refused crossing is recorded as blocked for the bot’s owner and nobody else, with or without a job', (t) => {
  const h = harness(t);
  const job = h.shell();
  h.policy.recordBlockedEgress({
    workerId: job.workerId,
    botId: h.bot.id,
    chatId: job.chatId,
    jobId: job.id,
    host: 'evil.example',
    reason: 'not_allowed',
  });
  const member = h.store.createBot({
    name: 'Member bot',
    instructions: 'Read',
    provider: 'fake',
    model: 'fake',
  });
  h.privacy.recordBot(member.id, 'account:member');
  h.policy.recordBlockedEgress({
    workerId: 'host-1',
    botId: member.id,
    chatId: null,
    jobId: 'cloud-binding-2',
    host: 'other.example',
    reason: 'not_allowed',
  });
  const blocked = (account: string) =>
    h.policy
      .egressAudit(account)
      .filter((entry) => entry.decision === 'blocked')
      .map((entry) => entry.host);
  assert.deepEqual(blocked('owner'), ['evil.example']);
  assert.deepEqual(blocked('account:member'), ['other.example']);
  assert.deepEqual(h.policy.egressAudit('account:foreign'), []);
});
