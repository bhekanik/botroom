import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Privacy } from '../../server/access/index.ts';
import { publicBrief } from '../../server/tools/public-research/context.ts';
import { TOOL_SINKS } from '../../server/policy/tool-sinks.ts';
import type { TestContext } from 'node:test';
import type { PolicyCard, ToolCallRequest } from '../../server/policy/index.ts';

type Decided = { decision: string; card: PolicyCard };

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const bot = store.createBot({
    name: 'Researcher',
    instructions: 'Private.',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Research');
  const privacy = new Privacy(store);
  privacy.recordBot(bot.id, 'owner');
  privacy.recordChat('chat', 'owner');
  const policy = new Policy(store);
  policy.owns = (account, id) => privacy.ownsBot(account, id!);
  let calls = 0;
  const call = (changes?: Partial<ToolCallRequest>) =>
    policy.decideToolCall({
      name: 'public_research',
      args: { brief: 'Exact public brief.\nAll this text leaves.' },
      chatId: 'chat',
      botId: bot.id,
      account: 'owner',
      principals: [bot.id],
      rootRunId: 'root',
      trust: { labels: { integrity: 'trusted', confidentiality: 'public' } },
      requestKey: `tool-${++calls}`,
      deadline: Date.now() + 60000,
      ...changes,
    }) as Decided;
  const answer = (card: PolicyCard, extra = {}, account = 'owner') =>
    policy.decideCard(
      { id: card.id, fingerprint: card.fingerprint, decision: 'allow', ...extra },
      account,
    );
  return { store, policy, bot, call, answer };
}

test('public brief declassification always asks, preserves every byte and permits one exact owner use', (t) => {
  const h = fixture(t);
  const asked = h.call();
  assert.equal(TOOL_SINKS.public_research!.sink, 'net.send');
  assert.equal(TOOL_SINKS.public_research!.dataClass, 'private');
  assert.equal(asked.decision, 'ask');
  assert.equal(asked.card.payload.args!.brief, 'Exact public brief.\nAll this text leaves.');
  assert.equal(asked.card.payload.capabilityOffer, undefined);
  assert.equal(
    h.call({ trust: { unattended: true } }).decision,
    'deny',
    'an unattended run cannot start public research',
  );
  assert.equal(h.policy.card(asked.card.id)!.status, 'pending');
  assert.throws(() => h.answer(asked.card, {}, 'wrong'), /owner/);
  assert.throws(() => h.answer(asked.card, { remember: true }), /once only/);
  assert.throws(() => h.answer(asked.card, { grant: true, expiry: '30d' }), /once only/);
  const deadline = asked.card.deadline;
  h.policy.carry('chat', deadline, deadline + 60000);
  assert.equal(
    h.policy.card(asked.card.id)!.deadline,
    deadline,
    'task housekeeping cannot extend this approval',
  );
  h.answer(asked.card);
  assert.notEqual(h.call({ args: { brief: 'Altered brief.' } }).decision, 'allow');
  assert.notEqual(h.call({ rootRunId: 'another-root' }).decision, 'allow');
  assert.notEqual(h.call({ account: 'wrong' }).decision, 'allow');
  assert.notEqual(h.call({ botId: 'wrong' }).decision, 'allow');
  assert.equal(h.call().decision, 'allow');
  assert.equal(h.call().decision, 'deny', 'the approved brief cannot replay');
});

test('the public brief parser rejects forged mode and hidden extra fields', () => {
  for (const args of [
    { brief: 'x', public: true },
    { brief: 'x', rootRunId: 'forged' },
    { brief: '' },
    { brief: 'x'.repeat(4001) },
  ])
    assert.throws(() => publicBrief(args));
});

test('automatic policy allowance requires server verification and cannot override a pending or refused card', (t) => {
  const h = fixture(t);
  assert.equal(h.call({ publicAuthorizationId: 'forged' }).decision, 'ask');
  h.policy.reviewedPublicBrief = () => true;
  assert.equal(
    h.call({ publicAuthorizationId: 'checked' }).decision,
    'ask',
    'a pending owner decision wins',
  );
  const card = h.policy.cards()[0]!;
  h.store.db.prepare("UPDATE policy_cards SET status='denied' WHERE id=?").run(card.id);
  assert.equal(h.call({ publicAuthorizationId: 'checked' }).decision, 'deny', 'a refusal wins');
  assert.equal(
    h.call({ args: { brief: 'Another public brief.' }, publicAuthorizationId: 'checked' }).decision,
    'allow',
  );
});
