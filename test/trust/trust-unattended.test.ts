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
import type { JobSubmission, WorkerMessage } from '../../server/execution/index.ts';
import type { CapabilityScope } from '../../server/trust/index.ts';

const READ = "curl -q --noproxy '*' -sS https://api.example.com/items";
const SEND = "curl -q --noproxy '*' -sS -X POST https://api.example.com/items";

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
    name: 'Scheduler',
    instructions: 'Run errands',
    provider: 'fake',
    model: 'fake',
  });
  store.addChat('chat', bot.id, 'Errands');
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
  execution.attach(identity.workerId, new Socket());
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
  const MAIL = {
    integrity: 'untrusted',
    confidentiality: 'private',
    sources: [{ kind: 'mail', id: 'mail-1', name: 'Mail', at: 1 }],
  };
  const shell = (command = READ, { untrusted = false, ...extra }: Partial<JobSubmission> = {}) =>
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
          ...extra,
        },
      ).id,
    )!;
  const grant = (sink: string, scope: CapabilityScope) =>
    policy.grantCapability({
      account: 'owner',
      botId: bot.id,
      sink,
      scope,
      dataClass: 'private',
      expiresAt: Date.now() + 60_000,
      createdBy: 'owner',
    });
  return { store, execution, policy, bot, shell, grant };
}

test('an unattended run that read outside content cannot open a new read or send destination, and leaves no card', (t) => {
  const h = harness(t);
  for (const command of [READ, SEND]) {
    const job = h.shell(command, { untrusted: true, unattended: true });
    assert.equal(job.status, 'cancelled', command);
    assert.match(job.reason, /scheduled run read outside content/i);
  }
  assert.equal(h.policy.cards('chat').length, 0, 'no card is left for nobody to answer');
});

test('a capability granted in advance still lets the unattended run act', (t) => {
  const h = harness(t);
  h.grant('net.read', { hosts: ['api.example.com'], methods: ['GET', 'HEAD'] });
  assert.equal(h.shell(READ, { untrusted: true, unattended: true }).status, 'running');
});

test('a job written without labels by an unattended run is treated as marked and refused, never carded', (t) => {
  const h = harness(t);
  const job = h.shell(SEND, { unattended: true, labels: null });
  assert.equal(job.status, 'cancelled');
  assert.match(job.reason, /scheduled run read outside content/i);
  assert.equal(h.policy.cards('chat').length, 0);
});
