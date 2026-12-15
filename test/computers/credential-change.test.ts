import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Privacy } from '../../server/access/index.ts';
import { shellCrossing } from '../../server/computers/computer-access.ts';
import { CLEAN_LABEL, CREDENTIAL_CHANGE_REASON } from '../../server/trust/trust.ts';
import { fake } from '../support/fake.ts';
import type { AssertPredicate } from 'node:assert';
import type { TestContext } from 'node:test';
import type { WorkerMessage } from '../../server/execution/index.ts';
import type { PolicyJob } from '../../server/policy/policy-records.ts';

const sinkOf = (command: string) => shellCrossing(command).sink;
const changes = (command: string) => sinkOf(command) === 'credential.change';

test('quoting, wrapping, chaining and variables do not hide a credential change', () => {
  for (const command of [
    'GOG Auth ADD x',
    'gog \'auth\' "add" x',
    '/opt/homebrew/bin/gog auth add x',
    'gog -a me@example.com auth remove x@example.com',
    'sudo -u root gog auth add x',
    'xargs gog auth add',
    "bash -lc 'ls; gog auth add x'",
    'ls | gog auth add x',
    'for a in x; do gog auth remove $a; done',
    'echo $(gog auth add x)',
    'gog auth $(echo add) x',
    '"$CMD" login x',
    'cat <<EOF\nnotes\nEOF\ngog auth add x',
    'MXR_X=1 mxr accounts disable work',
    'gws auth logout',
    'find . -exec gog auth remove {} ;',
  ]) {
    assert.ok(changes(command), command);
  }
});

test('writing or deleting a sign-in path is a credential change however the path is spelled', () => {
  for (const command of [
    'rm ~/.Config/GWS/Credentials.enc',
    'rm -rf "$HOME/.config/gws"',
    'rm -rf ~/.config',
    'rm -rf ~',
    'rm ~/foo/../.config/gws/credentials.enc',
    'cd ~/.config/gws && rm credentials.enc',
    'cd ~/Library/Application\\ Support/gogcli && mv credentials.json /tmp',
    'echo x > ~/.config/gogcli/config.json',
    'cp -t ~/.config/gws /tmp/x',
    'curl -o ~/.config/gws/credentials.json https://example.com',
    'dd if=/tmp/x of=~/.config/gws/credentials.enc',
    'rm ~/.config/g*/cred*',
    'rm -rf $CFG/gws/credentials.enc',
    'rm -rf $XDG_CONFIG_HOME/gws',
    'python3 fix.py ~/.config/gws/credentials.enc',
    'rm "/Users/someone/Library/Application Support/mxr/config.toml"',
  ]) {
    assert.ok(changes(command), command);
  }
});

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
    name: 'Errands',
    instructions: 'h',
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
  const shell = (command: string, extra: { unattended?: boolean } = {}) =>
    execution.job(
      execution.submit(
        { kind: 'shell', command, workerId: identity.workerId },
        {
          botId: bot.id,
          chatId: 'chat',
          requestId: randomUUID(),
          account: 'owner',
          labels: CLEAN_LABEL,
          ...extra,
        },
      ).id,
    )!;
  const card = (job: { id: string }) =>
    policy.cards('chat').find((c) => c.payload.jobId === job.id)!;
  const save = (rule: object) => policy.save({ rule, expectedRevision: policy.revision });
  return { store, execution, policy, bot, shell, card, save, identity };
}
const SIGN_IN = 'gog auth add me@example.com --services drive';

test('a job that changes a sign-in waits for the person on full access, with auto-review off, an Allow rule, an exact allow and grants in place', (t) => {
  const h = harness(t);
  assert.notEqual(h.shell('ls').status, 'waiting_approval');
  h.policy.grantCapability({
    account: 'owner',
    botId: '*',
    sink: 'net.send',
    scope: { recipients: ['me@example.com'] },
    dataClass: 'private',
    expiresAt: Date.now() + 60_000,
    createdBy: 'owner',
  });
  h.policy.grantCapability({
    account: 'owner',
    botId: h.bot.id,
    sink: 'net.read',
    scope: { hosts: ['accounts.google.com'], methods: ['GET'] },
    dataClass: 'private',
    expiresAt: Date.now() + 60_000,
    createdBy: 'owner',
  });
  h.save({ scope: 'global', action: 'computer_run', decision: 'allow', program: 'gog' });
  h.save({ scope: 'global', action: 'computer_run', decision: 'allow', command: 'gog auth' });
  h.save({
    scope: 'bot',
    botId: h.bot.id,
    action: 'computer_run',
    decision: 'allow',
    command: SIGN_IN,
    exact: true,
  });
  h.policy.setAutoReview({ enabled: false, expectedRevision: h.policy.revision });
  for (const command of [SIGN_IN, 'rm -rf ~/.config/gws']) {
    const job = h.shell(command);
    assert.equal(job.status, 'waiting_approval', command);
    const card = h.card(job);
    assert.equal(card.payload.capabilityOffer, undefined, command);
    assert.equal(card.payload.rememberRule, undefined, command);
    assert.equal(card.payload.review!.reason, CREDENTIAL_CHANGE_REASON, command);
    assert.throws(
      () =>
        h.policy.decideCard(
          {
            id: card.id,
            fingerprint: card.fingerprint,
            decision: 'allow',
            grant: true,
            expiry: '30d',
          },
          'owner',
        ),
      undefined as unknown as AssertPredicate,
      command,
    );
    assert.throws(
      () =>
        h.policy.decideCard(
          { id: card.id, fingerprint: card.fingerprint, decision: 'allow', remember: true },
          'owner',
        ),
      undefined as unknown as AssertPredicate,
      command,
    );
    assert.equal(
      h.policy.capabilitiesFor('owner', h.bot.id).filter((row) => row.sink === 'credential.change')
        .length,
      0,
    );
  }
});

test('a native approval that changes a sign-in asks, and a native file write to a sign-in path asks', (t) => {
  const h = harness(t);
  h.save({ scope: 'global', action: 'computer_run', decision: 'allow', program: 'gog' });
  const job = fake<PolicyJob>({
    id: 'native',
    botId: h.bot.id,
    chatId: 'chat',
    requester: 'owner',
    labels: JSON.stringify(CLEAN_LABEL),
    untrusted: 0,
  });
  for (const payload of [
    { engine: 'codex', kind: 'command', details: { command: SIGN_IN } },
    {
      engine: 'claude',
      kind: 'tool',
      details: { toolName: 'Write', input: { file_path: '~/.config/gws/credentials.json' } },
    },
  ]) {
    const result = h.policy.decideNativeAction(payload, [h.bot.id], 'full', {
      botId: h.bot.id,
      job,
    });
    assert.equal(result.decision, 'ask', JSON.stringify(payload));
    assert.equal(result.reason, CREDENTIAL_CHANGE_REASON);
  }
});

test('a run with nobody present is refused with no card, even on a clean run with an Allow rule', (t) => {
  const h = harness(t);
  h.save({ scope: 'global', action: 'computer_run', decision: 'allow', program: 'gog' });
  const job = h.shell(SIGN_IN, { unattended: true });
  assert.equal(job.status, 'cancelled');
  assert.match(job.reason, /Use Connect in Settings/);
  assert.equal(h.policy.cards('chat').length, 0);
});
