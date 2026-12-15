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

type Allowed = { capabilityId?: string };

const SEND = 'mxr send 01JDRAFT7Q';
const POST = "curl -q --noproxy '*' -sS -X POST https://api.example.com/items";
const OTHER_POST = POST.replace('api.example.com', 'other.example.com');
const MAIL = {
  integrity: 'untrusted',
  confidentiality: 'private',
  sources: [{ kind: 'mail', id: 'mail-1', name: 'Mail', at: 1 }],
};

class Socket extends EventEmitter {
  declare readyState: number;
  frames: { type: string; job?: { id: string; command?: string } }[] = [];
  constructor() {
    super();
    this.readyState = 1;
  }
  send(frame: string) {
    this.frames.push(JSON.parse(frame));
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
  const shell = (command = SEND, untrusted = true) =>
    execution.job(
      execution.submit(
        { kind: 'shell', command, workerId: worker.workerId },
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
      sink: 'net.send',
      scope: { recipients: ['sam@example.com'] },
      dataClass: 'private',
      expiresAt: Date.now() + 60_000,
      createdBy: 'owner',
      ...extra,
    });
  const grantCard = (review: PolicyCard) =>
    policy.decideCard(
      {
        id: review.id,
        fingerprint: review.fingerprint,
        decision: 'allow',
        grant: true,
        expiry: review.payload.capabilityOffer!.expiry,
      },
      'owner',
    );
  return { store, execution, policy, bot, shell, card, grant, grantCard, socket };
}

test('a marked send offers a host grant, and grant also approves the current action', (t) => {
  const h = harness(t);
  const first = h.shell(POST);
  assert.equal(first.status, 'waiting_approval');
  const review = h.card(first);
  assert.equal(review.payload.rememberRule, undefined);
  assert.deepEqual(review.payload.capabilityOffer, {
    sink: 'net.send',
    scope: { hosts: ['api.example.com'], methods: ['POST'] },
    dataClass: 'private',
    expiry: '30d',
    expiries: ['30d', '90d', 'none'],
  });
  h.grantCard(review);
  const capabilities = h.policy.capabilitiesFor('owner', h.bot.id);
  assert.equal(capabilities.length, 1);
  assert.equal(capabilities[0]!.sink, 'net.send');
  assert.ok(
    Math.abs(capabilities[0]!.expiresAt! - (Date.now() + 30 * 24 * 60 * 60 * 1000)) < 5_000,
    'a private send defaults to 30 days',
  );
  assert.equal(h.policy.rules().length, 0);
  const second = h.shell(POST);
  const authorization = h.policy.authorizeJob(second) as ReturnType<Policy['authorizeJob']> &
    Allowed;
  assert.equal(authorization.decision, 'allow');
  assert.equal(authorization.capabilityId, capabilities[0]!.id);
  assert.equal(h.shell(OTHER_POST).status, 'waiting_approval');
  const put = h.shell(POST.replace('-X POST', '-X PUT'));
  assert.equal(
    put.status,
    'waiting_approval',
    'a POST grant does not cover a PUT to the same host',
  );
  assert.deepEqual(h.card(put).payload.capabilityOffer!.scope.methods, ['PUT']);
});

test('an mxr send, reply or forward is refused with no card and never reaches the computer, because its card cannot show the message (D-975)', (t) => {
  const h = harness(t);
  h.grant();
  for (const command of [
    SEND,
    'mxr send --to sam@example.com',
    'mxr reply 42',
    'mxr forward 42 --account work',
    `${SEND} && echo done`,
    `bash -c '${SEND}'`,
  ])
    for (const untrusted of [true, false]) {
      const job = h.shell(command, untrusted);
      assert.equal(job.status, 'cancelled', command);
      assert.equal(h.card(job), undefined, `${command}: no card to approve`);
    }
  assert.equal(h.socket.frames.filter((frame) => frame.type === 'execute').length, 0);
  for (const command of ['mxr search lease', 'mxr draft --to sam@example.com']) {
    const job = h.shell(command);
    assert.notEqual(job.status, 'cancelled', `${command} is not a send of a stored draft`);
  }
});

const SHELL_MESSAGES = [
  ['a body in an echo pipe', "echo 'Hello  ' | mail -s 'Invoice' sam@example.com"],
  ['unicode in subject and body', "mail -s 'Café ☕ 日本語' sam@example.com <<< 'Zoë 👩‍👩‍👧 naïve'"],
  ['trailing whitespace on the line', "printf 'hi' | msmtp sam@example.com   "],
  [
    'a heredoc with CRLF and trailing spaces',
    'mail -s Hi sam@example.com <<EOF\r\nOne  \r\nTwo\r\nEOF',
  ],
  ['a webhook send', `${POST} -d '{"text":"héllo"}'`],
] as const;

test('a shell message asks with its command as written, and the computer receives that exact command', (t) => {
  for (const [name, command] of SHELL_MESSAGES) {
    const h = harness(t);
    const job = h.shell(command);
    assert.equal(job.status, 'waiting_approval', name);
    const review = h.card(job);
    assert.equal(
      (review.payload.input as { command: string }).command,
      command,
      `${name}: the card holds the command as written`,
    );
    h.policy.decideCard(
      { id: review.id, fingerprint: review.fingerprint, decision: 'allow' },
      'owner',
    );
    h.execution.tick();
    const frame = h.socket.frames.filter((item) => item.type === 'execute').at(-1);
    assert.equal(frame?.job?.id, job.id, name);
    assert.equal(frame?.job?.command, command, `${name}: the computer runs what the card showed`);
  }
});

test('a curl send to four hosts raises a card with no grant offer, and never throws', (t) => {
  const h = harness(t);
  const hosts = ['api.example.com', 'b.example.com', 'c.example.com', 'd.example.com'];
  const job = h.shell(
    `curl -q --noproxy '*' -X POST ${hosts.map((host) => `https://${host}/items`).join(' ')}`,
  );
  assert.equal(job.status, 'waiting_approval');
  const review = h.card(job);
  assert.ok(review, 'a card is raised');
  assert.equal(review.payload.capabilityOffer, undefined);
});
