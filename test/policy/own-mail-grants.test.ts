import test from 'node:test';
import assert from 'node:assert/strict';
import { FixtureComposio } from '../support/app-connections-fixture.ts';
import { runTools } from '../support/run-tools-fixture.ts';
import type { TestContext } from 'node:test';

type WriteAnswer = { status: string; cardId?: string; message?: string; repeated?: boolean };

const BRIEF = {
  to: ['first@example.test'],
  cc: ['Owner@Example.test'],
  subject: 'Artificial morning brief',
  body: 'Fictional brief.',
  account: 'second@example.test',
};
const SCHEDULED = { trust: { scheduled: true, unattended: true } };

async function owner(t: TestContext) {
  const broker = new FixtureComposio();
  let chatId!: string, botId!: string;
  const { runtime } = await runTools(t, [], {
    keySecret: 'synthetic-own-mail-key',
    appConnections: { broker },
    people: () => [{ key: 'owner', name: 'Owner', email: 'owner@example.test' }],
    onRuntime: async ({ runtime, chat }) => {
      for (let i = 0; i < 2; i++)
        await runtime.appConnections.change('owner', {
          action: 'connect',
          app: 'googlesuper',
          services: ['gmail'],
        });
      await runtime.appConnections.change('owner', { action: 'check' });
      chatId = chat.id;
      botId = runtime.store.chat(chat.id)!.botId;
    },
  });
  let task = 0;
  const write = (input: unknown, extra: object = {}, root = 'root-chat') =>
    runtime.appConnections.write('owner', 'gmail_send', input, {
      botIds: [botId],
      chatId,
      taskId: `task-${++task}`,
      rootRunId: root,
      deadline: Date.now() + 600_000,
      trust: {},
      active: () => true,
      ...extra,
    }) as Promise<WriteAnswer>;
  const grant = (cardId: string) => {
    const card = runtime.policy.card(cardId)!;
    return runtime.policy.decideCard(
      {
        id: cardId,
        fingerprint: card.fingerprint,
        decision: 'allow',
        grant: true,
        expiry: '90d',
        scope: 'bot',
      },
      'owner',
    );
  };
  const approve = (cardId: string) => {
    const card = runtime.policy.card(cardId)!;
    return runtime.policy.decideCard(
      { id: cardId, fingerprint: card.fingerprint, decision: 'allow' },
      'owner',
    );
  };
  const granted = async () => {
    const asked = await write(BRIEF);
    grant(asked.cardId!);
    assert.equal((await write(BRIEF)).status, 'done');
    return runtime.policy.capabilitiesFor('owner', botId).find((row) => row.sink === 'net.send')!;
  };
  const plan = (recipients: string[], root: string) =>
    runtime.policy.proposeTaskCard({
      chatId,
      botId,
      account: 'owner',
      principals: [botId],
      rootRunId: root,
      intent: 'Email the brief',
      lines: [{ action: 'send', recipients }],
      trust: { scheduled: true, unattended: true },
      deadline: Date.now() + 600_000,
    });
  const cards = () =>
    (
      runtime.store.db
        .prepare(
          "SELECT COUNT(*) AS n FROM policy_cards WHERE json_extract(payload,'$.kind')='tool'",
        )
        .get() as { n: number }
    ).n;
  return { runtime, broker, write, grant, approve, granted, plan, cards };
}

test('a scheduled email only to the owner’s own addresses runs directly without a card and deduplicates within the same run', async (t) => {
  const f = await owner(t);
  const first = await f.write(BRIEF, SCHEDULED, 'root-early');
  assert.equal(first.status, 'done');
  assert.equal(f.cards(), 0, 'own-address scheduled email raises no card');
  assert.equal(f.broker.sent('GOOGLESUPER_SEND_EMAIL').length, 1);
  const repeated = await f.write(BRIEF, SCHEDULED, 'root-early');
  assert.deepEqual([repeated.status, repeated.repeated], ['done', true]);
  assert.equal(
    f.broker.sent('GOOGLESUPER_SEND_EMAIL').length,
    1,
    'same email in same run is not sent twice',
  );
  const morning = { ...BRIEF, subject: 'Artificial brief, next day' };
  assert.equal((await f.write(morning, SCHEDULED, 'root-morning')).status, 'done');
  assert.equal(f.broker.sent('GOOGLESUPER_SEND_EMAIL').length, 2);
  const initiative = await f.write(
    { ...BRIEF, subject: 'Artificial initiative brief' },
    { trust: { initiative: true } },
    'root-initiative',
  );
  assert.equal(
    initiative.status,
    'denied',
    'unsupervised self-started wake still cannot email without a grant',
  );
});

test('an email with any other recipient gets no grant offer and still asks, and is denied unattended', async (t) => {
  const f = await owner(t);
  for (const extra of [
    { to: ['first@example.test', 'friend@example.test'] },
    { bcc: ['friend@example.test'] },
    { cc: ['owner@example.test.evil'] },
  ]) {
    const email = { ...BRIEF, subject: `Artificial ${JSON.stringify(extra)}`, ...extra };
    const asked = await f.write(email);
    assert.equal(asked.status, 'needs_owner_approval');
    const card = f.runtime.policy.card(asked.cardId!)!;
    assert.equal(card.payload.capabilityOffer, undefined);
    assert.throws(() => f.grant(asked.cardId!), /approved once only/);
    const unattended = await f.write(email, SCHEDULED, 'root-morning');
    assert.equal(unattended.status, 'denied');
    assert.match(unattended.message!, /Nobody is here to approve this change/);
  }
  assert.equal(f.broker.sent('GOOGLESUPER_SEND_EMAIL').length, 0);
  assert.equal(f.plan(['friend@example.test'], 'root-plan').status, 'needs_owner_approval');
});

test('an own-account email in a secret-labeled run is still denied', async (t) => {
  const f = await owner(t);
  const secretSend = await f.write(
    BRIEF,
    { trust: { labels: { confidentiality: 'secret', integrity: 'trusted' } } },
    'root-secret',
  );
  assert.equal(secretSend.status, 'denied');
  assert.equal(f.broker.sent('GOOGLESUPER_SEND_EMAIL').length, 0);
});

test('a connected address stays an own address while its connection needs a new sign-in, and a send from that account says so with no card', async (t) => {
  const f = await owner(t);
  f.broker.expire('first@example.test');
  await f.runtime.appConnections.change('owner', { action: 'check' });
  const toBroken = await f.write({ ...BRIEF, cc: undefined }, SCHEDULED, 'root-broken');
  assert.equal(toBroken.status, 'done');
  const before = f.cards();
  const fromBroken = await f.write(
    { ...BRIEF, account: 'first@example.test' },
    SCHEDULED,
    'root-broken',
  );
  assert.equal(fromBroken.status, 'needs_reconnect');
  assert.match(fromBroken.message!, /sign in again/);
  assert.equal(f.cards(), before);
  assert.equal(f.broker.sent().length, 1);
});

test('a calendar event without external attendees runs directly while an invite with external attendees still asks', async (t) => {
  const f = await owner(t);
  assert.equal(f.plan(['first@example.test'], 'root-plan').status, 'needs_owner_approval');
  const external = await f.write({ ...BRIEF, bcc: ['friend@example.test'] });
  assert.equal(external.status, 'needs_owner_approval');
  assert.equal(f.runtime.policy.card(external.cardId!)!.status, 'pending');
});
