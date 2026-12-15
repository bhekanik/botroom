import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store/store.ts';
import { MessageReactionStorage } from '../../server/application/message-reaction-storage.ts';
import { createMessageInteractionApplication } from '../../server/application/message-interactions.ts';
import { ApplicationFailure } from '../../server/access/index.ts';
import type { TestContext } from 'node:test';

type Entry = {
  id: number;
  kind?: string;
  data?: unknown;
  model: { role: string; content: unknown; messageTarget?: unknown }[];
};

const owner = { account: 'owner', accountId: 'account-owner', context: 'context-owner' };
const target = { entryId: '17', messageIndex: 1 };
const entries: Entry[] = [
  {
    id: 17,
    model: [
      { role: 'toolResult', content: 'Hidden step.' },
      { role: 'assistant', content: [{ type: 'text', text: 'Visible reply.' }] },
    ],
  },
];
const change = (emoji = '❤️', expectedRevision = 0) => ({
  operationId: randomUUID(),
  target,
  emoji,
  expectedRevision,
});

function fixture(
  t: TestContext,
  extra: Partial<Parameters<typeof createMessageInteractionApplication>[0]> = {},
) {
  const store = new Store(':memory:');
  t.after(() => store.db.close());
  let principalValid = true,
    visible = true,
    writable = true;
  const events: string[] = [];
  const reactions = new MessageReactionStorage(store.db, (work) => store.tx(work));
  const app = createMessageInteractionApplication({
    reactions,
    assertPrincipal: async () => {
      if (!principalValid) throw new ApplicationFailure('operation_denied', 'Session ended.');
    },
    assertChat: (principal, chatId, action) => {
      if (!visible || principal.account !== 'owner' || !['chat', 'other-chat'].includes(chatId))
        throw new ApplicationFailure('not_found', 'Chat not found.');
      if (action === 'send' && !writable)
        throw new ApplicationFailure('operation_denied', 'Read only.');
    },
    readEntries: async (chatId) => (chatId === 'chat' ? entries : []),
    changed: (chatId) => {
      events.push(chatId);
    },
    ...extra,
  });
  return {
    app,
    reactions,
    store,
    events,
    revokeSession: () => {
      principalValid = false;
    },
    hide: () => {
      visible = false;
    },
    readOnly: () => {
      writable = false;
    },
  };
}

test('unreadable, missing and hidden targets never acquire reactions or expose a choice', async (t) => {
  const f = fixture(t);
  await assert.rejects(f.app.setMessageReaction(owner, 'other-chat', change()), {
    code: 'not_found',
  });
  await assert.rejects(
    f.app.setMessageReaction(owner, 'chat', {
      ...change(),
      target: { ...target, messageIndex: 0 },
    }),
    { code: 'not_found' },
  );
  await assert.rejects(
    f.app.readMessageInteractions({ ...owner, account: 'other' }, 'chat', { targets: [target] }),
    { code: 'not_found' },
  );
  await assert.rejects(
    f.app.setMessageReaction(
      {
        ...owner,
        token: { id: 'token', name: 'Automation', scopes: ['read', 'chat'], bots: null },
      },
      'chat',
      change(),
    ),
    { code: 'operation_denied' },
  );
  f.readOnly();
  await assert.rejects(f.app.setMessageReaction(owner, 'chat', change()), {
    code: 'operation_denied',
  });
  assert.deepEqual(f.events, []);
  assert.equal(
    (f.store.db.prepare('SELECT COUNT(*) AS n FROM message_reactions').get() as { n: number }).n,
    0,
  );
});

test(
  'authority revoked during a transcript read reveals no reactions and writes no choice',
  { timeout: 10_000 },
  async (t) => {
    const cases = [
      { revoke: 'revokeSession', operation: 'read', code: 'operation_denied' },
      { revoke: 'hide', operation: 'read', code: 'not_found' },
      { revoke: 'readOnly', operation: 'write', code: 'operation_denied' },
    ] as const;
    for (const { revoke, operation, code } of cases) {
      let release!: () => void, began!: () => void;
      const ready = new Promise<void>((resolve) => {
        began = resolve;
      });
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const f = fixture(t, {
        readEntries: async () => {
          began();
          await held;
          return entries;
        },
      });
      if (operation === 'read') f.reactions.set(owner.accountId, 'chat', change());
      const before = f.reactions.read(owner.accountId, 'chat', target);
      const pending =
        operation === 'read'
          ? f.app.readMessageInteractions(owner, 'chat', { targets: [target] })
          : f.app.setMessageReaction(owner, 'chat', change());
      await Promise.race([
        ready,
        pending.then(() => assert.fail('The interaction completed before its transcript read.')),
      ]);
      f[revoke]();
      release();
      await assert.rejects(pending, { code });
      assert.deepEqual(f.reactions.read(owner.accountId, 'chat', target), before);
      assert.deepEqual(f.events, []);
    }
  },
);

test('a choice stays with its account, chat and message, and one operation identity covers direct and group messages', async (t) => {
  const f = fixture(t, {
    readEntries: async () => [
      { id: 17, model: [0, 1, 2].map(() => ({ role: 'assistant', content: 'Reply.' })) },
    ],
  });
  const other = { ...owner, accountId: 'account-other' };
  const read = async (who: typeof owner, chatId = 'chat', messageIndex = 1) =>
    (
      await f.app.readMessageInteractions(who, chatId, {
        targets: [{ ...target, messageIndex }],
      })
    ).messages[0]!;
  const first = change();
  await f.app.setMessageReaction(owner, 'chat', first);
  await f.app.setMessageReaction(other, 'chat', change());
  assert.deepEqual((await read(owner)).reactions, [{ emoji: '❤️', count: 2, mine: true }]);
  assert.deepEqual((await read(owner, 'other-chat')).reactions, []);
  assert.deepEqual((await read(owner, 'chat', 2)).reactions, []);
  await f.app.setMessageReaction(other, 'other-chat', change('👍'));
  await f.app.setMessageReaction(owner, 'chat', { ...change(), emoji: null, expectedRevision: 1 });
  assert.deepEqual(await read(owner), {
    target,
    revision: 2,
    reactions: [{ emoji: '❤️', count: 1, mine: false }],
  });
  assert.deepEqual((await read(other)).reactions, [{ emoji: '❤️', count: 1, mine: true }]);
  await assert.rejects(f.app.setMessageReaction(owner, 'other-chat', first), {
    code: 'idempotency_conflict',
  });
  const group = new MessageReactionStorage(f.store.db, (work) => f.store.tx(work), 'group');
  assert.throws(() => group.set(owner.accountId, 'chat', first), { reason: 'operation' });
  assert.deepEqual(group.read(owner.accountId, 'chat', target).reactions, []);
});

test('self-reactions on user messages are rejected and bot reactions deliver a turn on add or change only', async (t) => {
  const deliveries: { emoji: string; operationId: string; text: string }[] = [];
  const f = fixture(t, {
    readEntries: async () => [
      {
        id: 17,
        model: [
          { role: 'user', content: [{ type: 'text', text: 'My own message.' }] },
          { role: 'assistant', content: [{ type: 'text', text: 'Bot reply.' }] },
        ],
      },
    ],
    deliverReaction: ({ emoji, operationId, target }) => {
      deliveries.push({ emoji, operationId, text: target.text });
    },
  });

  await assert.rejects(
    f.app.setMessageReaction(owner, 'chat', {
      ...change('👍'),
      target: { entryId: '17', messageIndex: 0 },
    }),
    { code: 'invalid_input' },
  );
  assert.equal(deliveries.length, 0);

  const first = change('👍', 0);
  await f.app.setMessageReaction(owner, 'chat', first);
  assert.deepEqual(deliveries, [
    {
      emoji: '👍',
      operationId: first.operationId,
      text: 'Bot reply.',
    },
  ]);

  await f.app.setMessageReaction(owner, 'chat', first);
  assert.deepEqual(
    deliveries.map((entry) => entry.emoji),
    ['👍'],
  );

  const second = change('❤️', 1);
  await f.app.setMessageReaction(owner, 'chat', second);
  assert.deepEqual(
    deliveries.map((entry) => entry.emoji),
    ['👍', '❤️'],
  );

  await f.app.setMessageReaction(owner, 'chat', {
    operationId: randomUUID(),
    target,
    emoji: null,
    expectedRevision: 2,
  });
  assert.deepEqual(
    deliveries.map((entry) => entry.emoji),
    ['👍', '❤️'],
  );
});
