import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Privacy } from '../../server/access/index.ts';
import { approvalPayload } from '../../workers/protocol/approvals.ts';
import { CLEAN_LABEL } from '../../server/trust/trust.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { Job, SubmittedLabels, WorkerMessage } from '../../server/execution/index.ts';
import type { CapabilityScope } from '../../server/trust/index.ts';

const MAIL = {
  integrity: 'untrusted',
  confidentiality: 'private',
  sources: [{ kind: 'mail', id: 'mail-1', name: 'Mail', at: 1 }],
};
const read = (url: string) => `curl -q --noproxy '*' -sS ${url}`;
const SEND = 'curl -q -sS -X POST https://hooks.example.com/notify';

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

function harness(t: TestContext, { extra = [] }: { extra?: string[] } = {}) {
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
  const worker = execution.enroll({ code, name: 'Mac' });
  const socket = new Socket();
  execution.attach(worker.workerId, socket);
  execution.receive(
    worker.workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities: ['exec:general', ...extra],
        platform: 'darwin',
        resources: { freeMemory: 1, cpuLoad: 0 },
      },
    }),
  );
  t.after(() => {
    execution.close();
    store.close();
  });
  const shell = (
    command: string,
    {
      labels = MAIL,
      unattended = false,
      untrusted = labels?.integrity === 'untrusted',
    }: { labels?: SubmittedLabels | null; unattended?: boolean; untrusted?: boolean } = {},
  ) => {
    const job = execution.job(
      execution.submit(
        { kind: 'shell', command, workerId: worker.workerId },
        {
          botId: bot.id,
          chatId: 'chat',
          requestId: randomUUID(),
          account: 'owner',
          labels,
          untrusted,
          unattended,
        },
      ).id,
    )!;
    if (job.status === 'running')
      execution.receive(
        worker.workerId,
        fake<WorkerMessage>({
          type: 'complete',
          jobId: job.id,
          generation: job.generation,
          status: 'completed',
          result: { exitCode: 0 },
        }),
      );
    return job;
  };
  const card = (job: Job) =>
    policy.cards('chat').find((row) => row.payload.jobId === job.id && !row.payload.blocked)!;
  const grant = (sink: string, scope: CapabilityScope) =>
    policy.grantCapability({
      account: 'owner',
      botId: bot.id,
      sink,
      scope,
      dataClass: 'private',
      expiresAt: Date.now() + 86_400_000,
      createdBy: 'owner',
    });
  const save = (rule: Record<string, unknown>) =>
    policy.save({
      rule: { scope: 'global', action: 'computer_run', ...rule },
      expectedRevision: policy.revision,
    });
  const cardCount = () =>
    (store.db.prepare('SELECT COUNT(*) AS n FROM policy_cards').get() as { n: number }).n;
  return { store, execution, policy, bot, worker, shell, card, grant, save, cardCount };
}

test('an Allow rule clears only auto-review: a program rule and an exact rule never clear a send (D-331)', (t) => {
  const h = harness(t);
  h.save({ decision: 'allow', program: 'curl' });
  h.save({ scope: 'bot', botId: h.bot.id, decision: 'allow', command: SEND, exact: true });
  for (const labels of [MAIL, CLEAN_LABEL]) {
    const job = h.shell(SEND, { labels });
    assert.equal(job.status, 'waiting_approval');
    assert.equal(
      h.card(job).payload.rememberRule,
      undefined,
      'a send is never remembered as an exact line',
    );
  }
  h.save({ decision: 'allow', program: 'rm' });
  assert.equal(h.shell('rm ~/notes-old.txt', { labels: CLEAN_LABEL }).status, 'running');
});

test('native: WebFetch after mail asks, a grant allows it and is recorded on the job, and a marked unattended unknown tool is refused', (t) => {
  const h = harness(t, { extra: ['engine:claude', 'auth:claude'] });
  const agent = (unattended = false) => {
    const job = h.execution.submit(
      { kind: 'agent', engine: 'claude', prompt: 'read', workspaceId: '~' },
      {
        botId: h.bot.id,
        chatId: 'chat',
        requestId: randomUUID(),
        account: 'owner',
        labels: MAIL,
        untrusted: true,
        unattended,
      },
    );
    return h.execution.job(job.id)!;
  };
  let n = 0;
  const ask = (job: Job, toolName: string, input: Record<string, unknown>) => {
    const request = {
      engine: 'claude',
      kind: 'tool',
      nativeRequestId: `n-${++n}`,
      sessionId: 'session-1',
      details: { toolName, input },
    };
    const { fingerprint } = approvalPayload(request, {
      jobId: job.id,
      generation: job.generation,
      workspaceId: '~',
      deadline: job.deadline,
      engine: 'claude',
    });
    h.execution.receive(
      h.worker.workerId,
      fake<WorkerMessage>({
        type: 'approval_request',
        jobId: job.id,
        generation: job.generation,
        approvalId: `approval-${n}`,
        fingerprint,
        request,
      }),
    );
    return h.execution.approval(`approval-${n}`)!;
  };
  const first = agent();
  const fetch = ask(first, 'WebFetch', { url: 'https://api.example.com/items' });
  assert.equal(fetch.status, 'pending');
  assert.equal(fetch.review!.decision, 'ask');
  h.execution.decideApproval({ id: fetch.id, fingerprint: fetch.fingerprint, decision: 'deny' });
  const capability = h.grant('net.read', { hosts: ['api.example.com'], methods: ['GET', 'HEAD'] });
  const allowed = ask(h.execution.job(first.id)!, 'WebFetch', {
    url: 'https://api.example.com/items',
  });
  assert.equal(allowed.status, 'approved');
  assert.equal(h.execution.job(first.id)!.capabilityId, capability.id);
  h.execution.receive(
    h.worker.workerId,
    fake<WorkerMessage>({
      type: 'complete',
      jobId: first.id,
      generation: first.generation,
      status: 'completed',
      result: { exitCode: 0 },
    }),
  );

  const unknown = ask(agent(true), 'mcp__mail__send', { to: 'sam@example.com' });
  assert.equal(unknown.status, 'denied');
  assert.match(unknown.review!.reason, /scheduled run read outside content/);
  assert.equal(
    (
      h.store.db
        .prepare("SELECT COUNT(*) AS n FROM execution_approvals WHERE status='pending'")
        .get() as { n: number }
    ).n,
    0,
    'nothing waits on a person',
  );
  assert.equal(h.cardCount(), 0);
});

test('with auto-review off, marked egress still asks and a clean GET still runs', (t) => {
  const h = harness(t);
  h.policy.setAutoReview({ enabled: false, expectedRevision: h.policy.revision });
  assert.equal(h.shell(read('https://new.example.com')).status, 'waiting_approval');
  assert.equal(
    h.shell('curl https://api.example.com/x', { labels: CLEAN_LABEL }).status,
    'running',
  );
});
