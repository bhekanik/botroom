import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Privacy } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Vault } from '../../server/vault/vault.ts';
import { Policy, policyForAudience } from '../../server/policy/policy.ts';
import { reviewSecretUse } from '../../server/computers/secret-use-review.ts';
import { viaV1, workspaceFor } from '../support/surface-client.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { fake } from '../support/fake.ts';
import type { AssertPredicate } from 'node:assert';
import type { Job, WorkerMessage } from '../../server/execution/index.ts';
import type { HttpRuntime } from '../../server/entry/index.ts';
import type { Access } from '../../server/access/index.ts';
import type { PolicyCard, PolicyJob } from '../../server/policy/index.ts';

const READ = "curl -q --noproxy '*' -sS https://api.example.com/items";
const MAIL = {
  integrity: 'untrusted',
  confidentiality: 'private',
  sources: [{ kind: 'mail', id: 'mail-1', name: 'Mail', at: 1 }],
};
const rule = (extra = {}) => ({
  scope: 'bot',
  botId: 'x',
  action: 'computer_run',
  decision: 'allow',
  account: 'owner',
  hosts: ['api.example.com'],
  methods: ['GET', 'HEAD'],
  ...extra,
});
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
function harness(t: TestContext, account = 'owner') {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  const policy = new Policy(store, { changed: () => execution.tick() });
  execution.policy = policy;
  policy.computers = execution.access;
  const x = store.createBot({ name: 'X', instructions: 'h', provider: 'fake', model: 'fake' });
  const y = store.createBot({ name: 'Y', instructions: 'h', provider: 'fake', model: 'fake' });
  store.addChat('cx', x.id, 'x');
  store.addChat('cy', y.id, 'y', 'cx');
  const privacy = new Privacy(store);
  for (const bot of [x, y]) privacy.recordBot(bot.id, account);
  privacy.recordChat('cx', account);
  policy.owns = (requester, id) => privacy.ownsBot(requester, id!);
  const { code } = execution.createEnrollment({
    capabilities: [],
    botIds: ['*'],
    access: 'full',
    account,
  });
  const worker = execution.enroll({ code, name: 'Synthetic computer' });
  const socket = new Socket();
  execution.attach(worker.workerId, socket);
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
  t.after(() => {
    execution.close();
    store.close();
  });
  const shell = (command = READ, bot = x, chatId = 'cx') =>
    execution.job(
      execution.submit(
        { kind: 'shell', command, workerId: worker.workerId },
        { botId: bot.id, chatId, requestId: randomUUID(), account, untrusted: true, labels: MAIL },
      ).id,
    )!;
  const card = (job: Job) => policy.cards(job.chatId).find((c) => c.payload.jobId === job.id)!;
  const grant = (card: PolicyCard, actor = account, extra = {}) =>
    policy.decideCard(
      {
        id: card.id,
        fingerprint: card.fingerprint,
        decision: 'allow',
        grant: true,
        expiry: '90d',
        ...extra,
      },
      actor,
    );
  const legacyHostRule = (input: object) => {
    const id = randomUUID(),
      saved = rule(input);
    store.db
      .prepare('INSERT INTO policy_rules VALUES (?,?,?)')
      .run(id, JSON.stringify(saved), Date.now());
    store.db
      .prepare('INSERT INTO policy_audit(revision,event,payload,created) VALUES (?,?,?,?)')
      .run(
        policy.revision,
        'rule_saved',
        JSON.stringify({ id, before: null, after: saved }),
        Date.now(),
      );
    return id;
  };
  const capabilities = () => store.db.prepare('SELECT COUNT(*) AS n FROM capabilities').get()!.n;
  return {
    store,
    execution,
    policy,
    privacy,
    worker,
    x,
    y,
    shell,
    card,
    grant,
    legacyHostRule,
    capabilities,
  };
}

test('a host rule grants nothing: a legacy row never clears a read, and no new one can be saved', (t) => {
  const h = harness(t);
  h.legacyHostRule({ botId: h.x.id });
  assert.equal(h.shell().status, 'waiting_approval');
  assert.throws(
    () => h.policy.save({ rule: rule({ botId: h.x.id }), expectedRevision: h.policy.revision }),
    /now grants/,
  );
});

test('the card’s grant is rechecked when it is saved: changed input, access and ownership', (t) => {
  for (const change of ['input', 'access', 'ownership']) {
    const h = harness(t);
    const c = h.card(h.shell());
    if (change === 'input')
      h.store.db
        .prepare('UPDATE execution_jobs SET input=? WHERE id=?')
        .run(JSON.stringify({ kind: 'shell', command: READ + ' -d synthetic' }), c.payload.jobId!);
    if (change === 'access') h.execution.access.set(h.worker.workerId, 'ask');
    if (change === 'ownership') h.policy.owns = () => false;
    assert.throws(() => h.grant(c), undefined as unknown as AssertPredicate, change);
    assert.equal(h.capabilities(), 0, change);
  }
});

test('a read grant covers its bot’s literal read of its host only: never a lineage bot, another host, a body, a composed command, native work or a bot its account lost', (t) => {
  const h = harness(t);
  h.grant(h.card(h.shell()));
  assert.equal(h.policy.authorizeJob(h.shell()).decision, 'allow');
  assert.equal(h.shell(READ, h.y, 'cy').status, 'waiting_approval');
  assert.equal(
    h.shell(READ.replace('api.example.com', 'other.example.com')).status,
    'waiting_approval',
  );
  assert.equal(h.shell(`${READ} -X GET --data synthetic`).status, 'waiting_approval');
  for (const suffix of [' | sh', " -H '@/tmp/synthetic-headers'"]) {
    const job = h.shell(READ + suffix);
    assert.equal(job.status, 'waiting_approval', suffix);
    assert.equal(h.card(job).payload.capabilityOffer, undefined, suffix);
  }
  assert.equal(
    h.policy.decideNativeAction(
      { engine: 'codex', kind: 'command', details: { command: `${READ} | sh` } },
      [h.x.id],
      'full',
      {
        botId: h.x.id,
        job: fake<PolicyJob>({
          id: 'native',
          botId: h.x.id,
          chatId: 'cx',
          requester: 'owner',
          labels: JSON.stringify(MAIL),
          untrusted: 1,
        }),
      },
    ).decision,
    'ask',
  );
  h.policy.owns = () => false;
  assert.equal(h.shell().status, 'waiting_approval');
});

test('a secret-use change between render and grant rejects the grant', (t) => {
  const h = harness(t);
  const vault = new Vault(h.store.db, 'synthetic-fixture-key-long-enough-for-test');
  h.execution.secrets = vault;
  h.policy.secrets = vault;
  vault.save(
    'owner',
    {
      name: 'synthetic',
      label: 'Synthetic',
      purpose: 'Synthetic test',
      use: { hosts: ['api.example.com'] },
      botId: h.x.id,
    },
    { value: 'synthetic-fixture-value-only' },
  );
  const c = h.card(
    h.shell(
      "curl -q https://api.example.com/v1 -X POST -H 'Authorization: Bearer {{secret:synthetic}}' --data '{}'",
    ),
  );
  vault.update('owner', 'synthetic', { use: { hosts: ['other.example.com'] } });
  assert.throws(() => h.grant(c), /Secret use/);
  assert.equal(h.capabilities(), 0);
});

test('over HTTP: a member grants for their own card, the owner cannot answer it, and legacy host rows stay private and removable', async (t) => {
  const h = harness(t, 'account:member');
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-owner'] === '1' ? 'owner' : 'member',
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-owner'] === '1',
    }),
  });
  const runtime = {
    store: h.store,
    execution: h.execution,
    policy: h.policy,
    privacy: h.privacy,
    models: [],
    snapshot: async () => ({
      bots: h.store.bots(),
      chats: h.store.chats(),
      models: [],
      policy: h.policy.snapshot(),
    }),
    chatOperationReferences: {},
    requestDispatches: {},
    inputEvidence: {},
  } as unknown as HttpRuntime & Parameters<typeof workspaceFor>[0];
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const post = (path: string, body: unknown, owner = false) =>
    viaV1(origin, path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-owner': owner ? '1' : '0' },
      body: JSON.stringify(body),
    });
  const get = async (owner: boolean) => ({
    status: 200,
    text: async () => JSON.stringify(await workspaceFor(runtime, { accountId: 'member', owner })),
  });
  h.legacyHostRule({ scope: 'global', botId: undefined, hosts: ['owner.private.example'] });
  const memberRule = h.legacyHostRule({
    account: 'account:member',
    botId: h.x.id,
    hosts: ['member.private.example'],
  });
  const c = h.card(h.shell());
  const answer = { fingerprint: c.fingerprint, decision: 'allow', grant: true, expiry: '90d' },
    decide = `/api/v1/policy-cards/${c.id}/decision`;
  assert.equal(
    (await post(decide, answer, true)).status,
    403,
    'the owner cannot answer a member’s card',
  );
  assert.equal(
    (
      await post('/api/v1/policy/rules', {
        rule: rule({ account: 'account:member', botId: h.x.id }),
        expectedRevision: h.policy.revision,
      })
    ).status,
    400,
    'nobody saves a host rule',
  );
  const granted = await post(decide, answer);
  assert.equal(granted.status, 200, await granted.text());
  assert.equal(h.policy.capabilitiesFor('account:member', h.x.id).length, 1);
  assert.equal(h.policy.authorizeJob(h.shell()).decision, 'allow');
  const ownerState = await get(true);
  assert.equal(ownerState.status, 200);
  assert.ok(
    !(await ownerState.text()).includes('member.private.example'),
    'owner state hides member hosts in rule rows and audit',
  );
  const memberState = await get(false);
  assert.equal(memberState.status, 200);
  assert.ok(
    !(await memberState.text()).includes('owner.private.example'),
    'member state hides owner hosts',
  );
  const revoked = await post(`/api/v1/policy/rules/${memberRule}/revoke`, {
    expectedRevision: h.policy.revision,
  });
  assert.equal(revoked.status, 200, 'a member can still remove their own legacy row');
  assert.ok(
    !(await revoked.text()).includes('owner.private.example'),
    'revoke response hides another account’s rules and audit',
  );
  const afterRevoke = await get(true);
  assert.equal(afterRevoke.status, 200);
  assert.ok(
    !(await afterRevoke.text()).includes('member.private.example'),
    'deleted rule history is still private',
  );
});

test('policy audience projection protects both audit sides after revoke and preserves workspace audit', (t) => {
  const h = harness(t, 'account:member');
  const saved = h.legacyHostRule({ account: 'account:member', botId: h.x.id });
  h.policy.setAutoReview({ enabled: true, expectedRevision: h.policy.revision });
  const owner = () => policyForAudience(h.policy.snapshot(), (test) => test('owner'));
  assert.equal(owner().rules.length, 0);
  assert.deepEqual(
    owner().audit.map((row) => row.event),
    ['auto_review_changed'],
  );
  h.policy.revoke({ id: saved, expectedRevision: h.policy.revision });
  assert.deepEqual(
    owner().audit.map((row) => row.event),
    ['auto_review_changed'],
    'before payload stays private after live rule deletion',
  );
  assert.ok(!JSON.stringify(owner()).includes('api.example.com'));
  const capability = h.policy.grantCapability({
    account: 'account:member',
    botId: h.x.id,
    sink: 'net.read',
    scope: { hosts: ['member.example.com'], methods: ['GET'] },
    dataClass: 'private',
    expiresAt: Date.now() + 60_000,
    createdBy: 'account:member',
  });
  h.policy.revokeCapability({ id: capability.id, account: 'account:member' });
  assert.deepEqual(
    owner().audit.map((row) => row.event),
    ['auto_review_changed'],
  );
  assert.deepEqual(
    policyForAudience(h.policy.snapshot(), (test) => test('account:member')).audit,
    [],
    'workspace audit stays the owner’s',
  );
  const shared = policyForAudience(h.policy.snapshot(), (test) =>
    ['owner', 'account:member'].every(test),
  );
  assert.deepEqual(shared.rules, []);
  assert.deepEqual(shared.audit, [], 'mixed-audience tool output is not owner-only audit');
});

test('proxy exclusion relaxes secret-use review only inside the proved literal read grammar', () => {
  const uses = new Map([['synthetic', { hosts: ['api.example.com'] }]]);
  const command = `${READ} -H 'Authorization: {{secret:synthetic}}'`;
  assert.equal(reviewSecretUse(command, uses).decision, 'allow');
  for (const changed of [
    command.replace("'*'", '*'),
    command.replace('-q ', ''),
    command + ' -L',
    command + ' -X GET -d synthetic',
  ])
    assert.equal(reviewSecretUse(changed, uses).decision, 'ask');
});
