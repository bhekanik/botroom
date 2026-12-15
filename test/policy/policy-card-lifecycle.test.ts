import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { settleCardNotNeeded } from '../../server/policy/policy-card-states.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { CardPayload } from '../../server/policy/policy-records.ts';

const STATUSES = [
  'pending',
  'approved',
  'applied',
  'denied',
  'expired',
  'invalidated',
  'cancelled',
];

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  const bot = store.createBot({ name: 'A', instructions: 'A', provider: 'fake', model: 'fake' });
  store.addChat('a', bot.id, 'A');
  const execution = new Execution(store.db);
  const policy = new Policy(store, { changed: () => execution.tick() });
  execution.policy = policy;
  t.after(() => {
    execution.close();
    store.close();
  });
  let n = 0;
  const card = (
    status: string,
    payload: CardPayload = { kind: 'job', jobId: 'j1' },
    key = `k${++n}`,
  ) => {
    const made = policy.request({
      chatId: 'a',
      requestKey: key,
      payload,
      deadline: Date.now() + 600_000,
    });
    store.db.prepare('UPDATE policy_cards SET status=? WHERE id=?').run(status, made.id);
    return made;
  };
  const status = (id: string) =>
    store.db.prepare('SELECT status FROM policy_cards WHERE id=?').get(id)!.status;
  return { store, bot, execution, policy, card, status };
}

test('a computer losing access voids its pending and approved cards and leaves settled ones alone', (t) => {
  const f = fixture(t);
  const payload = fake<CardPayload>({ kind: 'job', jobId: 'j1', computer: { id: 'w1' } });
  const seeded = STATUSES.map((status) => ({ status, row: f.card(status, payload) }));
  f.policy.invalidateComputer('w1');
  for (const { status, row } of seeded)
    assert.equal(
      f.status(row.id),
      ['pending', 'approved'].includes(status) ? 'invalidated' : status,
      status,
    );
});

test('an answer decides a pending card once: allow approves, deny declines, and a later answer cannot flip it', (t) => {
  const f = fixture(t);
  const allowed = f.card('pending');
  const approved = f.policy.decideCard({
    id: allowed.id,
    fingerprint: allowed.fingerprint,
    decision: 'allow',
  });
  assert.equal(approved!.status, 'approved');
  assert.equal(
    f.policy.decideCard({ id: allowed.id, fingerprint: allowed.fingerprint, decision: 'allow' })!
      .status,
    'approved',
  );
  assert.throws(
    () =>
      f.policy.decideCard({ id: allowed.id, fingerprint: allowed.fingerprint, decision: 'deny' }),
    /stale, settled, expired or cancelled/,
  );
  assert.equal(f.status(allowed.id), 'approved');

  const refused = f.card('pending');
  assert.equal(
    f.policy.decideCard({ id: refused.id, fingerprint: refused.fingerprint, decision: 'deny' })!
      .status,
    'denied',
  );
  assert.throws(
    () =>
      f.policy.decideCard({ id: refused.id, fingerprint: refused.fingerprint, decision: 'allow' }),
    /stale, settled, expired or cancelled/,
  );
  assert.equal(f.status(refused.id), 'denied');
});

test('an expired, cancelled, invalidated, declined, late or wrong-fingerprint review can never be approved', (t) => {
  const f = fixture(t);
  for (const status of ['expired', 'invalidated', 'cancelled', 'denied']) {
    const row = f.card(status);
    assert.throws(
      () => f.policy.decideCard({ id: row.id, fingerprint: row.fingerprint, decision: 'allow' }),
      /stale, settled, expired or cancelled/,
      status,
    );
    assert.equal(f.status(row.id), status);
  }
  const forged = f.card('pending');
  assert.throws(
    () => f.policy.decideCard({ id: forged.id, fingerprint: 'forged', decision: 'allow' }),
    /stale, settled, expired or cancelled/,
  );
  const late = f.card('pending');
  f.store.db.prepare('UPDATE policy_cards SET deadline=1 WHERE id=?').run(late.id);
  assert.throws(
    () => f.policy.decideCard({ id: late.id, fingerprint: late.fingerprint, decision: 'allow' }),
    /stale, settled, expired or cancelled/,
  );
});

test('an applied rule card is spent by its own decision even though saving the rule bumps the revision', (t) => {
  const f = fixture(t);
  const rule = {
    scope: 'global',
    action: 'file_write',
    workspaceId: 'scratch',
    path: 'z',
    decision: 'allow',
  };
  const row = f.card('pending', { kind: 'rule', rule });
  const decided = f.policy.decideCard({
    id: row.id,
    fingerprint: row.fingerprint,
    decision: 'allow',
  });
  assert.equal(decided!.status, 'applied');
  assert.equal(f.policy.outcome(row.id)!.applied, true);
  assert.equal(f.policy.rules().length, 1);
  f.policy.decideCard({ id: row.id, fingerprint: row.fingerprint, decision: 'allow' });
  assert.equal(f.policy.rules().length, 1, 'a replay never saves the rule twice');
  assert.throws(
    () => f.policy.decideCard({ id: row.id, fingerprint: row.fingerprint, decision: 'deny' }),
    /stale, settled, expired or cancelled/,
  );
});

test('a spent tool card is spent once, and only at the revision and before the deadline it was approved at', (t) => {
  const f = fixture(t);
  const payload = { kind: 'tool', exact: 'E', rootRunId: 'r' };
  const row = f.card('approved', payload);
  f.store.db.prepare('UPDATE policy_cards SET revision=revision+5 WHERE id=?').run(row.id);
  assert.equal(
    f.policy.spendToolCard('a', 'r', 'E'),
    null,
    'a card approved under another revision is not spent',
  );
  assert.equal(f.status(row.id), 'approved');
  f.store.db
    .prepare('UPDATE policy_cards SET revision=? WHERE id=?')
    .run(f.policy.revision, row.id);
  f.store.db.prepare('UPDATE policy_cards SET deadline=1 WHERE id=?').run(row.id);
  assert.equal(
    f.policy.spendToolCard('a', 'r', 'E'),
    null,
    'a card past its deadline is not spent',
  );
  f.store.db
    .prepare('UPDATE policy_cards SET deadline=? WHERE id=?')
    .run(Date.now() + 60_000, row.id);
  assert.equal(f.policy.spendToolCard('a', 'r', 'E'), row.id);
  assert.equal(f.status(row.id), 'applied');
  assert.equal(f.policy.spendToolCard('a', 'r', 'E'), null, 'a spent card is not spent twice');
  const other = f.card('pending', { ...payload, exact: 'F' });
  assert.equal(f.policy.spendToolCard('a', 'r', 'F'), null, 'a card nobody approved is not spent');
  assert.equal(f.status(other.id), 'pending');
});

test('settling a card as not_needed requires a non-empty reason and records the outcome', (t) => {
  const f = fixture(t);
  const row = f.card('pending');
  assert.throws(() => settleCardNotNeeded(f.store.db, row.id, '   '), /non-empty reason/);
  assert.equal(f.status(row.id), 'pending');
  assert.equal(settleCardNotNeeded(f.store.db, row.id, 'Covered by a live grant.'), true);
  assert.equal(f.status(row.id), 'invalidated');
  assert.deepEqual(f.policy.outcome(row.id), {
    decision: 'not_needed',
    reason: 'Covered by a live grant.',
  });
  assert.equal(settleCardNotNeeded(f.store.db, row.id, 'Covered by a live grant.'), false);
});

test('write decisions never reuse an expired pending or approved tool card', (t) => {
  const f = fixture(t);
  f.policy.owns = () => true;
  const run = f.store.beginRun('a', 'req-expired-cards')!;
  const writeArgs = {
    name: 'connected_write',
    args: { to: 'alex@example.test', body: 'hi' },
    chatId: 'a',
    botId: f.bot.id,
    account: 'owner',
    principals: [f.bot.id],
    rootRunId: run.rootRunId,
    deadline: Date.now() + 60_000,
    trust: {},
    review: { title: 'Send note', words: 'Send note', reason: 'Needs review', destination: 'mail' },
  };
  const cardIdOf = (decision: unknown): string => {
    const id = (decision as { cardId?: unknown } | null)?.cardId;
    assert.equal(typeof id, 'string');
    return id as string;
  };
  const first = f.policy.decideConnectionWrite({ ...writeArgs, requestKey: 'conn-1' });
  assert.equal(first.decision, 'ask');
  const firstId = cardIdOf(first);
  f.store.db.prepare('UPDATE policy_cards SET deadline=? WHERE id=?').run(Date.now() - 1, firstId);
  const second = f.policy.decideConnectionWrite({ ...writeArgs, requestKey: 'conn-2' });
  assert.equal(second.decision, 'ask');
  const secondId = cardIdOf(second);
  assert.notEqual(secondId, firstId);
  assert.equal(f.status(firstId), 'expired');

  f.store.db
    .prepare("UPDATE policy_cards SET status='approved', deadline=? WHERE id=?")
    .run(Date.now() - 1, secondId);
  const third = f.policy.decideConnectionWrite({ ...writeArgs, requestKey: 'conn-3' });
  assert.equal(third.decision, 'ask');
  const thirdId = cardIdOf(third);
  assert.notEqual(thirdId, secondId);
  assert.equal(f.status(secondId), 'expired');

  const toolArgs = {
    name: 'web_read',
    args: { url: 'https://example.test/private' },
    chatId: 'a',
    botId: f.bot.id,
    account: 'owner',
    principals: [f.bot.id],
    rootRunId: run.rootRunId,
    deadline: Date.now() + 60_000,
    trust: { untrusted: true },
  };
  const firstTool = f.policy.decideToolCall({ ...toolArgs, requestKey: 'tool-1' });
  assert.equal(firstTool?.decision, 'ask');
  const firstToolId = cardIdOf(firstTool);
  f.store.db
    .prepare('UPDATE policy_cards SET deadline=? WHERE id=?')
    .run(Date.now() - 1, firstToolId);
  const secondTool = f.policy.decideToolCall({ ...toolArgs, requestKey: 'tool-2' });
  assert.equal(secondTool?.decision, 'ask');
  assert.notEqual(cardIdOf(secondTool), firstToolId);
});

test('cards expiring right at the deadline between read and consumption are never reused or spent', (t) => {
  const f = fixture(t);
  f.policy.owns = () => true;
  const run = f.store.beginRun('a', 'req-clock-boundary')!;
  const baseNow = Date.now();
  const realNow = Date.now;
  let clock = baseNow;
  Date.now = () => clock;
  t.after(() => {
    Date.now = realNow;
  });

  const writeArgs = {
    name: 'connected_write',
    args: { to: 'alex@example.test', body: 'hi' },
    chatId: 'a',
    botId: f.bot.id,
    account: 'owner',
    principals: [f.bot.id],
    rootRunId: run.rootRunId,
    deadline: baseNow + 100,
    trust: {},
    review: { title: 'Send note', words: 'Send note', reason: 'Needs review', destination: 'mail' },
  };
  const first = f.policy.decideConnectionWrite({ ...writeArgs, requestKey: 'boundary-1' });
  const firstId = (first as { cardId: string }).cardId;
  let calls = 0;
  Date.now = () => (++calls === 1 ? baseNow + 50 : baseNow + 100);
  const second = f.policy.decideConnectionWrite({
    ...writeArgs,
    deadline: baseNow + 500,
    requestKey: 'boundary-2',
  });
  assert.equal(second.decision, 'ask');
  assert.notEqual((second as { cardId: string }).cardId, firstId);

  Date.now = () => baseNow;
  const approved = f.card('approved', { kind: 'tool', exact: 'CLK', rootRunId: 'r-clk' });
  f.store.db
    .prepare('UPDATE policy_cards SET deadline=? WHERE id=?')
    .run(baseNow + 100, approved.id);
  let spendCalls = 0;
  Date.now = () => (++spendCalls === 1 ? baseNow + 50 : baseNow + 100);
  assert.equal(f.policy.spendToolCard('a', 'r-clk', 'CLK'), null);
  assert.equal(f.status(approved.id), 'approved');
});

test('saving a bot-scoped rule invalidates only that bot and keeps unrelated bots cards alive', (t) => {
  const f = fixture(t);
  const otherBot = f.store.createBot({
    name: 'Other',
    instructions: 'Helper',
    provider: 'openai',
    model: 'gpt-6-luna',
  });
  f.store.addChat('b', otherBot.id, 'Other');
  const cardA = f.card('pending');
  const cardB = f.policy.request({
    chatId: 'b',
    requestKey: 'other-bot-card',
    payload: fake<CardPayload>({ kind: 'tool', tool: 'mail_send', botId: otherBot.id }),
    deadline: Date.now() + 60_000,
  });
  f.policy.save({
    rule: {
      scope: 'bot',
      botId: f.bot.id,
      action: 'file_write',
      decision: 'allow',
      workspaceId: 'scratch',
      pathPrefix: 'notes',
    },
    expectedRevision: f.policy.revision,
  });
  assert.equal(f.status(cardA.id), 'invalidated');
  assert.equal(f.status(cardB.id), 'pending');
  const approvedB = f.policy.decideCard({
    id: cardB.id,
    fingerprint: cardB.fingerprint,
    decision: 'allow',
  });
  assert.equal(approvedB?.status, 'approved');
});
