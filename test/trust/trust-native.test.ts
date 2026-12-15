import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Privacy } from '../../server/access/index.ts';
import { UNSHOWN_SEND_REASON } from '../../server/trust/trust.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { NativePayload } from '../../server/computers/index.ts';
import type { CapabilityGrant, PolicyJob } from '../../server/policy/index.ts';

type Allowed = { capabilityId?: string };

function harness(t: TestContext) {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  const policy = new Policy(store, { changed() {} });
  const bot = store.createBot({
    name: 'Coder',
    instructions: 'Code',
    provider: 'fake',
    model: 'fake',
  });
  store.addChat('chat', bot.id, 'Code');
  const privacy = new Privacy(store);
  privacy.recordBot(bot.id, 'owner');
  privacy.recordChat('chat', 'owner');
  policy.owns = (account, botId) => privacy.ownsBot(account, botId!);
  t.after(() => {
    execution.close();
    store.close();
  });
  let n = 0;
  const job = (extra: Partial<PolicyJob> = {}) =>
    fake<PolicyJob>({
      id: `job-${++n}`,
      botId: bot.id,
      chatId: 'chat',
      requester: 'owner',
      untrusted: 1,
      unattended: 0,
      labels: null,
      ...extra,
    });
  const fetchPayload = (url: string): NativePayload => ({
    engine: 'claude',
    kind: 'tool',
    details: { toolName: 'WebFetch', input: { url } },
  });
  const bash = (command: string): NativePayload => ({
    engine: 'claude',
    kind: 'tool',
    details: { toolName: 'Bash', input: { command } },
  });
  const decide = (payload: NativePayload, extra: Partial<PolicyJob> = {}) =>
    policy.decideNativeAction(payload, [bot.id], 'full', { botId: bot.id, job: job(extra) });
  const grant = (sink: string, scope: CapabilityGrant['scope']) =>
    policy.grantCapability({
      account: 'owner',
      botId: bot.id,
      sink,
      scope,
      dataClass: 'private',
      expiresAt: Date.now() + 60_000,
      createdBy: 'owner',
    });
  return { store, policy, bot, decide, fetchPayload, bash, grant };
}

test('a native WebFetch after outside content asks, and a matching read capability allows it with an audit row', (t) => {
  const h = harness(t);
  assert.equal(h.decide(h.fetchPayload('https://api.example.com/items')).decision, 'ask');
  const capability = h.grant('net.read', { hosts: ['api.example.com'], methods: ['GET', 'HEAD'] });
  const allowed = h.decide(h.fetchPayload('https://api.example.com/items'));
  assert.equal(allowed.decision, 'allow');
  assert.equal((allowed as Allowed).capabilityId, capability.id);
  assert.equal(
    h.store.db
      .prepare('SELECT COUNT(*) AS n FROM egress_audit WHERE capabilityId=?')
      .get(capability.id)!.n,
    1,
  );
  h.store.db.exec('ALTER TABLE execution_jobs RENAME TO execution_jobs_gone');
  assert.deepEqual(
    [
      h.decide(h.fetchPayload('https://api.example.com/items')).decision,
      h.decide(h.fetchPayload('https://api.example.com/items')).reason,
    ],
    ['deny', 'The crossing could not be recorded.'],
  );
  h.store.db.exec('ALTER TABLE execution_jobs_gone RENAME TO execution_jobs');
  assert.equal(
    h.decide(h.fetchPayload('https://other.example.com/')).decision,
    'ask',
    'another host is not covered',
  );
  assert.equal(
    h.decide(h.fetchPayload('http://api.example.com/items')).decision,
    'ask',
    'plain http is not a typed read',
  );
});

test('a native send line asks without a capability and runs with one', (t) => {
  const h = harness(t);
  const send = h.bash('curl -q -sS -X POST https://hooks.example.com/notify');
  assert.notEqual(h.decide(send).decision, 'allow');
  const capability = h.grant('net.send', { hosts: ['hooks.example.com'], methods: ['POST'] });
  const allowed = h.decide(send);
  assert.equal(allowed.decision, 'allow');
  assert.equal((allowed as Allowed).capabilityId, capability.id);
});

test('a native job that read nothing keeps its plain web reads, and a marked one asks for a web search', (t) => {
  const h = harness(t);
  const clean = {
    untrusted: 0,
    labels: JSON.stringify({ integrity: 'trusted', confidentiality: 'public', sources: [] }),
  };
  assert.equal(h.decide(h.fetchPayload('https://api.example.com/items'), clean).decision, 'allow');
  assert.equal(
    h.decide(
      {
        engine: 'claude',
        kind: 'tool',
        details: { toolName: 'WebSearch', input: { query: 'lease' } },
      } as NativePayload,
      clean,
    ).decision,
    'allow',
  );
  assert.equal(
    h.decide({
      engine: 'claude',
      kind: 'tool',
      details: { toolName: 'WebSearch', input: { query: 'lease' } },
    } as NativePayload).decision,
    'ask',
  );
  const unknown = {
    engine: 'claude',
    kind: 'tool',
    details: { toolName: 'mcp__crm__export', input: {} },
  };
  assert.equal(h.decide(unknown).decision, 'ask');
  assert.equal(h.decide(unknown, { unattended: 1 }).decision, 'deny');
  assert.equal(
    h.decide(unknown, { ...clean, unattended: 1 }).decision,
    'ask',
    'a run that read nothing keeps the card path',
  );
});

test('a native agent that runs an mxr send is refused, like a shell command, because its card cannot show the message (D-975)', (t) => {
  const h = harness(t);
  for (const command of ['mxr send 01JDRAFT7Q', 'mxr reply 42'])
    assert.deepEqual(
      (({ decision, reason }) => ({ decision, reason }))(h.decide(h.bash(command))),
      { decision: 'deny', reason: UNSHOWN_SEND_REASON },
      command,
    );
});
