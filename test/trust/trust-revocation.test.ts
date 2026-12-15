import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Privacy } from '../../server/access/index.ts';
import { CLEAN_LABEL } from '../../server/trust/trust.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { Job, SubmittedLabels, WorkerMessage } from '../../server/execution/index.ts';

const MAIL = {
  integrity: 'untrusted',
  confidentiality: 'private',
  sources: [{ kind: 'mail', id: 'mail-1', name: 'Mail', at: 1 }],
};
const SEND = 'curl -q -sS -X POST https://hooks.example.com/notify';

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

function harness(t: TestContext) {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  const policy = new Policy(store, { changed: () => execution.tick() });
  execution.policy = policy;
  policy.computers = execution.access;
  const bot = store.createBot({
    name: 'Sender',
    instructions: 'Send',
    provider: 'fake',
    model: 'fake',
  });
  store.addChat('chat', bot.id, 'Send');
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
  t.after(() => {
    execution.close();
    store.close();
  });
  const shell = (command = SEND, labels: SubmittedLabels | null = MAIL) =>
    execution.job(
      execution.submit(
        { kind: 'shell', command, workerId: worker.workerId },
        {
          botId: bot.id,
          chatId: 'chat',
          requestId: randomUUID(),
          account: 'owner',
          labels,
          untrusted: labels?.integrity === 'untrusted',
        },
      ).id,
    )!;
  const finish = (job: Job) =>
    execution.receive(
      worker.workerId,
      fake<WorkerMessage>({
        type: 'complete',
        jobId: job.id,
        generation: execution.job(job.id)!.generation,
        status: 'completed',
        result: { exitCode: 0 },
      }),
    );
  const card = (job: Job) => policy.cards('chat').find((row) => row.payload.jobId === job.id)!;
  const grant = () =>
    policy.grantCapability({
      account: 'owner',
      botId: bot.id,
      sink: 'net.send',
      scope: { hosts: ['hooks.example.com'], methods: ['POST'] },
      dataClass: 'private',
      expiresAt: Date.now() + 86_400_000,
      createdBy: 'owner',
    });
  const occupy = () => shell('sleep 100', CLEAN_LABEL);
  return { store, execution, policy, bot, worker, shell, finish, card, grant, occupy };
}

type Harness = ReturnType<typeof harness>;
const cancelledCode = (h: Harness, job: Job) =>
  (
    h.execution.events(job.id).find((event) => event.kind === 'cancelled') as
      | { payload: { code?: string } }
      | undefined
  )?.payload.code;

test('grant from the card, revoke before dispatch: the job is refused, its card no longer applies, an unrelated card stays open, and the next send asks', (t) => {
  const h = harness(t);
  const busy = h.occupy();
  assert.equal(busy.status, 'running');
  const other = h.shell('curl -q -sS -X POST https://other.example.com/notify');
  assert.equal(other.status, 'waiting_approval');
  const job = h.shell();
  assert.equal(job.status, 'waiting_approval');
  const review = h.card(job);
  h.policy.decideCard(
    {
      id: review.id,
      fingerprint: review.fingerprint,
      decision: 'allow',
      grant: true,
      expiry: '30d',
    },
    'owner',
  );
  const waiting = h.execution.job(job.id)!;
  assert.equal(waiting.status, 'waiting_resource', 'approved, not yet dispatched');
  const capabilityId = waiting.capabilityId!;
  assert.match(capabilityId, /^cap_/);
  const revision = h.policy.revision;
  h.policy.revokeCapability({ id: capabilityId, account: 'owner' });
  assert.equal(
    h.policy.revision,
    revision,
    'a revocation only narrows, so other open cards keep their revision',
  );
  assert.equal(h.policy.card(review.id)!.status, 'invalidated');
  const listed = h.policy.cards().find((entry) => entry.id === review.id);
  assert.equal(listed?.payload.live, false);
  assert.equal(listed?.payload.revoked, true);
  assert.equal(h.card(other).status, 'pending', 'an unrelated send is still waiting on the person');
  assert.equal(
    (
      h.store.db
        .prepare("SELECT COUNT(*) AS n FROM policy_audit WHERE event='capability_revoked'")
        .get() as { n: number }
    ).n,
    1,
  );
  const refused = h.execution.job(job.id)!;
  assert.equal(refused.status, 'cancelled');
  assert.match(refused.reason, /^The grant for this was revoked\./);
  assert.equal(
    cancelledCode(h, job),
    'capability_revoked',
    'the cancellation carries the typed reason (D-523)',
  );
  assert.equal(refused.workerId, null, 'never dispatched on the old authority');
  h.finish(busy);
  assert.equal(h.shell().status, 'waiting_approval', 'the next identical send asks again');
});

test('a job a grant authorised without a card is refused at its next check once the grant is revoked or expires', (t) => {
  for (const lose of ['revoke', 'expire']) {
    const h = harness(t);
    const busy = h.occupy();
    const capability = h.grant();
    const job = h.shell();
    assert.equal(job.status, 'waiting_resource', lose);
    assert.equal(h.execution.job(job.id)!.capabilityId, capability.id, lose);
    if (lose === 'revoke') h.policy.revokeCapability({ id: capability.id, account: 'owner' });
    else {
      h.store.db
        .prepare('UPDATE capabilities SET expiresAt=? WHERE id=?')
        .run(Date.now() - 1, capability.id);
      h.execution.tick();
    }
    const refused = h.execution.job(job.id)!;
    assert.equal(refused.status, 'cancelled', lose);
    assert.match(
      refused.reason,
      lose === 'revoke' ? /grant for this was revoked/ : /grant for this has expired/,
      lose,
    );
    assert.equal(cancelledCode(h, job), lose === 'revoke' ? 'capability_revoked' : undefined, lose);
    h.finish(busy);
  }
});

test('a crossing that cannot be recorded is refused with a plain reason, and the dispatcher carries on with the next job', (t) => {
  const h = harness(t);
  h.grant();
  h.policy.recordCapabilityUse = () => {
    throw new Error('disk I/O error');
  };
  h.execution.dispatching = true;
  const send = h.shell(),
    local = h.shell('ls', CLEAN_LABEL);
  h.execution.dispatching = false;
  h.execution.tick();
  assert.equal(h.execution.job(send.id)!.status, 'cancelled');
  assert.match(h.execution.job(send.id)!.reason, /^The crossing could not be recorded\./);
  assert.equal(h.execution.job(local.id)!.status, 'running', 'the next job was still dispatched');
});

test('a card over 16 KiB is never built: the action is refused with payload_too_large and no card row', (t) => {
  const h = harness(t);
  const command = `curl https://api.example.com/${'a'.repeat(9000)}`;
  const job = h.shell(command);
  assert.equal(job.status, 'cancelled');
  assert.match(job.reason, /too large to show on an approval card/);
  assert.equal(
    (h.store.db.prepare('SELECT COUNT(*) AS n FROM policy_cards').get() as { n: number }).n,
    0,
  );
  assert.equal(
    (h.policy.authorizeJob(h.execution.job(job.id)!) as { code?: string }).code,
    'payload_too_large',
  );
  assert.equal(
    (h.store.db.prepare('SELECT COUNT(*) AS n FROM policy_cards').get() as { n: number }).n,
    0,
  );
});

test('at 100 pending cards a new crossing is refused with approval_backlog, and a blocked record does not count', (t) => {
  const h = harness(t);
  for (let i = 0; i < 100; i++) {
    h.store.db
      .prepare("INSERT INTO policy_cards VALUES (?,?,?,?,?,?,'pending',?,?)")
      .run(
        randomUUID(),
        'chat',
        `filler-${i}`,
        'f',
        h.policy.revision,
        '{"kind":"job"}',
        Date.now() + 60_000,
        Date.now(),
      );
  }
  const job = h.shell();
  assert.equal(job.status, 'cancelled');
  assert.match(job.reason, /Too many approvals are waiting/);
  assert.equal(
    (h.policy.authorizeJob(h.execution.job(job.id)!) as { code?: string }).code,
    'approval_backlog',
  );
  h.policy.save({
    rule: { scope: 'global', action: 'computer_run', decision: 'deny', program: 'curl' },
    expectedRevision: h.policy.revision,
  });
  const blocked = h.shell();
  assert.equal(blocked.status, 'cancelled');
  assert.match(blocked.reason, /^Blocked by your rule: send to hooks\.example\.com\./);
  assert.equal(
    h.policy.cards('chat').find((row) => row.payload.jobId === blocked.id)?.status,
    'denied',
  );
});

test('a host Allow rule becomes one grant for its exact host and methods once, and a restart never brings a revoked one back', (t) => {
  const h = harness(t);
  const restart = () => new Policy(h.store, { changed: () => {} });
  const live = () =>
    h.policy
      .capabilitiesFor('owner', h.bot.id)
      .map(({ botId, sink, scope }) => ({ botId, sink, scope }));
  const rule = {
    scope: 'bot',
    botId: h.bot.id,
    action: 'computer_run',
    decision: 'allow',
    program: 'curl',
    hosts: ['api.example.com'],
    methods: ['GET'],
    account: 'owner',
  };
  h.store.db
    .prepare('INSERT INTO policy_rules VALUES (?,?,1)')
    .run('host-rule', JSON.stringify(rule));
  assert.equal(restart().cutOver(), 1);
  assert.deepEqual(live(), [
    {
      botId: h.bot.id,
      sink: 'net.read',
      scope: { hosts: ['api.example.com'], methods: ['GET'] },
    },
  ]);
  const [granted] = h.policy.capabilitiesFor('owner', h.bot.id);
  h.policy.revokeCapability({ id: granted!.id, account: 'owner' });
  assert.equal(restart().cutOver(), 0);
  assert.deepEqual(live(), []);
});
