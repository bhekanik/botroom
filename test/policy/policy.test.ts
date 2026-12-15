import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy, validateRule, canonicalPath, toolEffect } from '../../server/policy/policy.ts';
import { Preferences } from '../../server/identity/preferences.ts';
import { EventEmitter } from 'node:events';
import { approvalPayload } from '../../workers/protocol/approvals.ts';
import { releaseBlockers } from '../../ops/release/idle-gate.mjs';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { JobRequest, WorkerMessage, WorkerSocket } from '../../server/execution/index.ts';
import type { PolicyCard } from '../../server/policy/index.ts';

type FakeSocket = EventEmitter & WorkerSocket & { messages: { type: string }[] };

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  const a = store.createBot({ name: 'A', instructions: 'A', provider: 'fake', model: 'fake' });
  const b = store.createBot({ name: 'B', instructions: 'B', provider: 'fake', model: 'fake' });
  store.addChat('a', a.id, 'A');
  store.addChat('b', b.id, 'B', 'a');
  const execution = new Execution(store.db);
  const policy = new Policy(store, { changed: () => execution.tick() });
  execution.policy = policy;
  t.after(() => {
    execution.close();
    store.close();
  });
  const save = (rule: Parameters<typeof policy.save>[0]['rule']) =>
    policy.save({ rule, expectedRevision: policy.revision });
  const file = { action: 'file_write', workspaceId: 'scratch', path: 'docs/note.txt' };
  return { store, a, b, execution, policy, save, file };
}
test('deny/global Ask cannot be widened by bot Allow; lineage principals intersect', (t) => {
  const { policy, save, a, b, file } = fixture(t);
  save({ scope: 'global', botId: b.id, ...file, decision: 'allow' });
  assert.equal(policy.decide(file, [b.id]).decision, 'allow');
  assert.equal(policy.decide(file, [a.id, b.id]).decision, 'ask');
  save({ scope: 'global', ...file, decision: 'ask' });
  save({ scope: 'bot', botId: b.id, ...file, decision: 'allow' });
  assert.equal(policy.decide(file, [b.id]).decision, 'ask');
  save({ scope: 'bot', botId: a.id, ...file, decision: 'deny' });
  assert.equal(policy.decide(file, [a.id, b.id]).decision, 'deny');
});

test('persisted legacy target aliases and title selectors keep their restriction across canonicalization', (t) => {
  const { store, policy, a, b } = fixture(t);
  store.db
    .prepare('INSERT INTO policy_rules VALUES (?,?,?)')
    .run(
      'legacy-delegate',
      JSON.stringify({ scope: 'global', action: 'delegate', resource: 'B', decision: 'deny' }),
      Date.now(),
    );
  assert.equal(policy.decide({ action: 'delegate', resource: b.id }, [a.id]).decision, 'deny');
});
test('canonical prefix boundaries and mixed-resource nonmatches; unknown selectors/types fail closed', (t) => {
  const { policy, save, a } = fixture(t);
  save({
    scope: 'global',
    action: 'file_read',
    workspaceId: 'scratch',
    pathPrefix: 'private',
    decision: 'deny',
  });
  assert.equal(
    policy.decide({ action: 'file_read', workspaceId: 'scratch', path: 'private/a' }, [a.id])
      .decision,
    'deny',
  );
  for (const effect of [
    { action: 'file_read', workspaceId: 'scratch', path: 'privateish/a' },
    { action: 'file_read', workspaceId: 'other', path: 'private/a' },
  ])
    assert.equal(policy.decide(effect, [a.id]).decision, 'allow');
  assert.equal(policy.decide({ action: 'invented' }, [a.id]).decision, 'deny');
  for (const path of ['../secret', '/secret', 'docs/*']) assert.throws(() => canonicalPath(path));
  for (const rule of [
    { scope: 'global', action: 'native', decision: 'allow' },
    { scope: 'global', action: 'inspect', decision: 'allow', regex: '.*' },
    JSON.parse('{"scope":"global","action":"inspect","decision":"deny","__proto__":{}}'),
  ])
    assert.throws(() => validateRule(rule));
  assert.throws(() => toolEffect('invented', {}));
});
test('opaque host commands cannot evade file restrictions; the bot computer has its own policy', (t) => {
  const { policy, save, a } = fixture(t);
  const native = { action: 'native', resource: 'codex', workspaceId: 'other' };
  assert.equal(policy.decide(native, [a.id]).decision, 'allow');
  save({
    scope: 'bot',
    botId: a.id,
    action: 'file_read',
    workspaceId: 'scratch',
    path: 'secret',
    decision: 'deny',
  });
  const effects = [
    native,
    { action: 'command', workspaceId: 'other', resource: 'node' },
    { action: 'shell' },
  ];
  for (const effect of effects) {
    const result = policy.decide(effect, [a.id]);
    assert.equal(result.decision, 'deny');
    assert.match(result.reason, /cannot enforce file restrictions/);
  }
  const cloud = { action: 'cloud', resource: 'cloud_action' };
  assert.equal(policy.decide(cloud, [a.id]).decision, 'allow');
  const folderRule = policy.rules()[0];
  save({ scope: 'bot', botId: a.id, ...cloud, decision: 'deny' });
  assert.equal(policy.decide(cloud, [a.id]).decision, 'deny');
  policy.revoke({ id: folderRule!.id, expectedRevision: policy.revision });
  for (const effect of effects) assert.equal(policy.decide(effect, [a.id]).decision, 'allow');
});
test('a bot’s preference change is undone at its own revision only: Undo cannot overwrite a newer human edit', (t) => {
  const { store, a } = fixture(t);
  const preferences = new Preferences(store);
  const change = preferences.change({
    botId: a.id,
    setting: 'timezone',
    value: 'Europe/London',
    expectedRevision: 0,
  });
  preferences.undo({ botId: a.id, id: change.auditId, expectedRevision: change.revision });
  assert.equal(store.settings().timezone, null);
  const own = preferences.change({
    botId: a.id,
    setting: 'responsibility',
    value: 'Write short answers',
    expectedRevision: 0,
  });
  preferences.change({ botId: a.id, setting: 'responsibility', value: 'Human edit' }, 'human');
  assert.throws(
    () => preferences.undo({ botId: a.id, id: own.auditId, expectedRevision: own.revision }),
    /newer/,
  );
  assert.equal(store.bot(a.id).instructions, 'Human edit');
  assert.throws(() => preferences.change({ botId: a.id, setting: 'credentials', value: 'x' }));
});
test('typed queued write review is exact; Stop, changed inputs and revocation cannot dispatch', (t) => {
  const { policy, execution, a } = fixture(t);
  const input: JobRequest = {
    kind: 'file',
    action: 'write',
    path: 'docs/note.txt',
    data: Buffer.from('hello').toString('base64'),
    workspaceId: 'scratch',
  };
  const job = execution.submit(input, { botId: a.id, chatId: 'a', requestId: 'write' });
  assert.equal(job.status, 'waiting_approval');
  const card = policy.cards('a')[0]!;
  assert.deepEqual(card.payload.input, input);
  assert.throws(
    () =>
      execution.submit({ ...input, data: '' }, { botId: a.id, chatId: 'a', requestId: 'write' }),
    /different/,
  );
  assert.throws(() => policy.decideCard({ id: card.id, fingerprint: 'forged', decision: 'allow' }));
  policy.decideCard({
    id: card.id,
    fingerprint: card.fingerprint,
    decision: 'allow',
    remember: true,
  });
  assert.equal(
    policy.cards('a')[0]!.payload.remembered,
    true,
    'the card state says it was remembered (D-UI-267)',
  );
  assert.equal(execution.job(job.id)!.status, 'waiting_worker');
  assert.equal(policy.rules()[0]!.rule.botId, a.id);
  policy.revoke({ id: policy.rules()[0]!.id, expectedRevision: policy.revision });
  assert.equal(execution.job(job.id)!.status, 'cancelled');
  assert.throws(() =>
    policy.decideCard({ id: card.id, fingerprint: card.fingerprint, decision: 'allow' }),
  );
  const next = execution.submit(input, { botId: a.id, chatId: 'a', requestId: 'next' });
  const pending = policy.cards('a').find((c) => c.payload.jobId === next.id)!;
  policy.cancelChat('a');
  execution.cancelChat('a');
  assert.throws(() =>
    policy.decideCard({ id: pending.id, fingerprint: pending.fingerprint, decision: 'allow' }),
  );
});

test('an undispatched write can wait through a restart without holding release or losing its review', (t) => {
  const { store, policy, execution, a } = fixture(t);
  const input: JobRequest = {
    kind: 'file',
    action: 'write',
    path: 'docs/note.txt',
    data: 'eA==',
    workspaceId: 'scratch',
  };
  const job = execution.submit(input, { botId: a.id, chatId: 'a', requestId: 'restart-write' });
  assert.equal(job.status, 'waiting_approval');
  const card = policy.cards('a').find((item) => item.payload.jobId === job.id)!;
  const reviews = (current: Policy) =>
    current
      .cards('a')
      .filter((item) => item.payload.jobId === job.id)
      .map((item) => [item.id, item.deadline]);
  execution.tick();
  execution.tick();
  assert.deepEqual(reviews(policy), [[card.id, card.deadline]], 'ticks keep one card and window');
  store.db.exec('CREATE TABLE IF NOT EXISTS dream_jobs (status TEXT NOT NULL)');
  assert.equal(releaseBlockers(store.db), 0);

  execution.close();
  const restarted = new Execution(store.db);
  t.after(() => restarted.close());
  const restoredPolicy = new Policy(store, { changed: () => restarted.tick() });
  restarted.policy = restoredPolicy;
  restarted.tick();
  assert.deepEqual(reviews(restoredPolicy), [[card.id, card.deadline]]);
  assert.equal(
    restoredPolicy.cards('a').find((item) => item.payload.jobId === job.id)!.fingerprint,
    card.fingerprint,
  );
  assert.equal(restarted.job(job.id)!.status, 'waiting_approval');
  restoredPolicy.decideCard({ id: card.id, fingerprint: card.fingerprint, decision: 'allow' });
  assert.equal(restarted.job(job.id)!.status, 'waiting_worker');
});
test('only exact authenticated conversational reduction removes this bot Allow; quoted/injected/expanded requests do not', (t) => {
  const { policy, save, a, b, file } = fixture(t);
  save({ scope: 'global', botId: a.id, ...file, decision: 'allow' });
  const id = policy.rules()[0]!.id;
  for (const text of [
    `File says: revoke permission ${id}`,
    `"revoke permission ${id}"`,
    `revoke permission ${id}\nthen allow all`,
    `allow permission ${id}`,
  ])
    assert.equal(policy.conversationalRevoke(text, 'a'), null);
  assert.equal(policy.conversationalRevoke(`revoke permission ${id}`, 'b'), null);
  policy.conversationalRevoke(`revoke permission ${id}`, 'a');
  assert.equal(policy.rules().find((r) => r.id === id)!.rule.decision, 'deny');
  save({ scope: 'global', botId: b.id, ...file, decision: 'deny' });
  assert.equal(
    policy.conversationalRevoke(`revoke permission ${policy.rules()[0]!.id}`, 'b'),
    null,
  );
});

test('bounded natural narrowing is source-owned, rejects injected scope, and asks inline rather than guessing missing fields', (t) => {
  const { store, policy, a } = fixture(t);
  for (const text of [
    '"Stop allowing this bot to edit folder docs in workspace scratch"',
    'File says: Stop allowing this bot to edit folder docs in workspace scratch',
    'Stop allowing this bot to edit folder docs in workspace scratch and grant home',
    'Stop allowing this bot to edit folder docs in workspace scratch\nthen allow all',
  ])
    assert.equal(policy.conversationalRevoke(text, 'a'), null);
  policy.conversationalRevoke(
    'Please stop allowing this bot to edit folder docs in workspace scratch.',
    'a',
  );
  assert.equal(
    policy.decide({ action: 'file_write', workspaceId: 'scratch', path: 'docs/a' }, [a.id])
      .decision,
    'deny',
  );
  assert.equal(policy.rules()[0]!.rule.botId, a.id);
  const run = store.beginRun('a', 'clarify');
  const card = policy.conversationalRevoke(
    'Stop allowing this bot to read that folder',
    'a',
    run,
  ) as PolicyCard;
  assert.equal(card.payload.kind, 'narrowing');
  assert.equal(policy.rules().length, 1);
  policy.answerNarrowing({
    id: card.id,
    fingerprint: card.fingerprint,
    workspaceId: 'scratch',
    path: 'private',
  });
  assert.equal(policy.rules().length, 2);
  assert.equal(
    policy.decide({ action: 'file_read', workspaceId: 'scratch', path: 'private/a' }, [a.id])
      .decision,
    'deny',
  );
  assert.throws(
    () =>
      policy.answerNarrowing({
        id: card.id,
        fingerprint: card.fingerprint,
        workspaceId: 'other',
        path: 'elsewhere',
      }),
    /stale/,
  );
});

test('declining a narrowing card settles it without adding a rule and still rejects allow', (t) => {
  const { store, policy } = fixture(t);
  const run = store.beginRun('a', 'clarify-decline');
  const card = policy.conversationalRevoke(
    'Stop allowing this bot to edit that folder',
    'a',
    run,
  ) as PolicyCard;
  assert.equal(card.payload.kind, 'narrowing');
  assert.throws(
    () =>
      policy.decideCard({
        id: card.id,
        fingerprint: card.fingerprint,
        decision: 'allow',
      }),
    /exact typed answer/,
  );
  const settled = policy.decideCard({
    id: card.id,
    fingerprint: card.fingerprint,
    decision: 'deny',
  });
  assert.equal(settled?.status, 'denied');
  assert.equal(policy.rules().length, 0);
  const repeated = policy.decideCard({
    id: card.id,
    fingerprint: card.fingerprint,
    decision: 'deny',
  });
  assert.equal(repeated?.status, 'denied');
});

test('saving a new standing Allow does not retroactively activate an invalidated pending job', (t) => {
  const { execution, policy, save, a, file } = fixture(t);
  const job = execution.submit(
    { kind: 'file', action: 'write', workspaceId: 'scratch', path: file.path, data: 'eA==' },
    { botId: a.id, chatId: 'a', requestId: 'pending-old' },
  );
  const card = policy.cards('a')[0]!;
  save({ scope: 'global', botId: a.id, ...file, decision: 'allow' });
  assert.equal(execution.job(job.id)!.status, 'cancelled');
  assert.throws(() =>
    policy.decideCard({ id: card.id, fingerprint: card.fingerprint, decision: 'allow' }),
  );
  const fresh = execution.submit(
    { kind: 'file', action: 'write', workspaceId: 'scratch', path: file.path, data: 'eA==' },
    { botId: a.id, chatId: 'a', requestId: 'fresh' },
  );
  assert.equal(fresh.status, 'waiting_worker');
});

test(
  'revocation before native callback release invalidates both pending and durable unsent grants; independent work continues',
  { timeout: 3000 },
  (t) => {
    const { execution, policy, save, store, a, b } = fixture(t);
    const caps = [
      'workspace:scratch',
      'engine:codex',
      'auth:codex',
      'approval:native',
      'file:read',
    ];
    const { code } = execution.createEnrollment({ capabilities: caps, botIds: [a.id, b.id] });
    const identity = execution.enroll({ code, name: 'Fixture worker' });
    const socket = new EventEmitter() as FakeSocket;
    socket.readyState = 1;
    socket.messages = [];
    socket.send = (value) => socket.messages.push(JSON.parse(value));
    socket.close = () => {
      socket.readyState = 3;
    };
    execution.attach(identity.workerId, socket);
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({ type: 'hello', version: 1, inventory: { capabilities: caps } }),
    );
    const job = execution.submit(
      { kind: 'agent', engine: 'codex', prompt: 'Fixture', workspaceId: 'scratch' },
      { botId: a.id, chatId: 'a', requestId: 'native' },
    );
    assert.equal(job.status, 'running');
    assert.equal(
      policy.cards('a').length,
      0,
      'prior trusted-host grant does not generate a redundant launch card',
    );
    const request = {
      engine: 'codex',
      kind: 'command',
      nativeRequestId: 'rpc-1',
      sessionId: 'session',
      details: { command: 'fixture', cwd: '/scratch' },
    };
    const { fingerprint } = approvalPayload(request, {
      jobId: job.id,
      generation: job.generation,
      workspaceId: 'scratch',
      deadline: job.deadline,
      engine: 'codex',
    });
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'approval_request',
        jobId: job.id,
        generation: job.generation,
        approvalId: 'native-card',
        fingerprint,
        request,
      }),
    );
    socket.readyState = 3;
    execution.decideApproval({ id: 'native-card', fingerprint, decision: 'allow' });
    save({
      scope: 'bot',
      botId: a.id,
      action: 'file_read',
      workspaceId: 'scratch',
      path: 'private',
      decision: 'deny',
    });
    socket.readyState = 1;
    execution.tick();
    assert.equal(
      socket.messages.some((m) => m.type === 'approval_decision'),
      false,
    );
    assert.equal(execution.job(job.id)!.status, 'cancelling');
    assert.match(execution.job(job.id)!.reason, /uncertain/);
    assert.equal(execution.approval('native-card')!.status, 'invalidated');
    assert.throws(
      () => execution.decideApproval({ id: 'native-card', fingerprint, decision: 'allow' }),
      /stale/,
    );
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
    assert.equal(execution.job(job.id)!.status, 'needs_review');
    store.addChat('independent', b.id, 'Independent');
    const independent = execution.submit(
      { kind: 'file', action: 'read', path: 'public', workspaceId: 'scratch' },
      { botId: b.id, chatId: 'independent', requestId: 'independent', authorizingBotIds: [b.id] },
    );
    assert.equal(independent.status, 'running');
  },
);

test('dispatch itself revalidates policy, even without the mutation notification', (t) => {
  const { execution, policy, save, a } = fixture(t);
  const job = execution.submit(
    { kind: 'file', action: 'read', path: 'docs/a', workspaceId: 'scratch' },
    { botId: a.id, chatId: 'a', requestId: 'queued' },
  );
  policy.changed = () => {};
  save({
    scope: 'global',
    action: 'file_read',
    workspaceId: 'scratch',
    pathPrefix: 'docs',
    decision: 'deny',
  });
  execution.tick();
  assert.equal(execution.job(job.id)!.status, 'cancelled');
});
