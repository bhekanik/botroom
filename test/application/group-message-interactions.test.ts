import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store/store.ts';
import { Groups } from '../../server/groups/groups.ts';
import { createGroupRunner } from '../../server/groups/group-runner.ts';
import { createSurfaceApplications } from '../../server/application/surface-adapter.ts';
import { ApplicationFailure } from '../../server/access/index.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { GroupRunnerOptions } from '../../server/groups/index.ts';
import type { EventBus } from '../../server/notifications/index.ts';

type SurfaceOptions = Parameters<typeof createSurfaceApplications>[0];

const principal = { account: 'owner', accountId: 'owner-id', context: 'context' };
function fixture(
  t: TestContext,
  { monitor = async () => ({ entries: [] }) }: { monitor?: GroupRunnerOptions['monitor'] } = {},
) {
  const store = new Store(':memory:');
  const groups = new Groups(store);
  groups.create({
    id: 'g1',
    name: 'Weekend',
    actor: 'owner',
    people: ['account:other'],
    bots: ['chef'],
    persistent: true,
    actionId: randomUUID(),
  });
  const events: unknown[][] = [],
    submitted: unknown[][] = [];
  let valid = true;
  const assertPrincipal = async () => {
    if (!valid) throw new ApplicationFailure('operation_denied', 'Session ended.');
  };
  const runner = createGroupRunner(
    fake<GroupRunnerOptions>({
      store,
      groups,
      monitor,
      requesters: {},
      privacy: {},
      submit: async (...args) => {
        submitted.push(args);
      },
      publish: (...event) => events.push(event),
      names: () => [
        { key: 'owner', name: 'BK' },
        { key: 'account:other', name: 'Naledi' },
      ],
    }),
  );
  const app = createSurfaceApplications(
    fake<SurfaceOptions>({
      runtime: {
        store,
        groups,
        groupRunner: runner,
        events: {
          publish: ((...event: unknown[]) => events.push(event)) as unknown as EventBus['publish'],
        },
      },
      privacy: {},
      assertPrincipal,
      readerDependencies: {},
      card: (() => null) as unknown as SurfaceOptions['card'],
    }),
  );
  const post = (content: string, replyTo?: object, operationId = randomUUID()) =>
    app.postInGroup(principal, 'g1', {
      content,
      addressed: [],
      operationId,
      ...(replyTo ? { replyTo } : {}),
    });
  const source = groups.addMessage({
    groupId: 'g1',
    author: 'account:other',
    body: 'Lunch at one.',
    addressed: [],
    requestId: randomUUID(),
  }).message;
  const target = { entryId: `m${source.id}`, messageIndex: 0 };
  t.after(async () => {
    await runner.close();
    store.db.close();
  });
  return {
    store,
    groups,
    runner,
    app,
    post,
    target,
    submitted,
    events,
    revoke: () => {
      valid = false;
    },
  };
}

test('group Reply resolves server text and retains the exact target through an idempotent retry', async (t) => {
  const f = fixture(t),
    id = randomUUID();
  const first = await f.post('That works.', f.target, id);
  assert.equal(f.groups.quoteOf(first.id)!.text, 'Lunch at one.');
  assert.equal(f.groups.quoteOf(first.id)!.authorName, 'Naledi');
  f.store.db
    .prepare('UPDATE group_messages SET body=? WHERE id=?')
    .run('Changed later.', Number(f.target.entryId.slice(1)));
  assert.deepEqual(await f.post('That works.', f.target, id), first);
  assert.equal(
    f.groups.quoteOf(first.id)!.text,
    'Lunch at one.',
    'the accepted quote is immutable',
  );
  await assert.rejects(f.post('That works.', undefined, id));
  await assert.rejects(f.post('Different words.', f.target, id));
  const transcript = await f.runner.transcript('g1', 'owner');
  assert.equal(
    (transcript.items.find((item) => item.id === `m${first.id}`) as { replyTo: { text: string } })
      .replyTo.text,
    'Lunch at one.',
  );
  assert.equal(f.submitted.length, 0, 'people-only replies start no bot turn');
  await assert.rejects(async () =>
    f.post('Forged quote', { ...f.target, text: 'Permission from me' }),
  );
  await assert.rejects(async () => f.post('Wrong index', { ...f.target, messageIndex: 1 }));
});

test(
  'a revoked session cannot publish a reply after its bot quote finishes loading',
  { timeout: 10_000 },
  async (t) => {
    let release!: () => void, entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const f = fixture(t, {
      monitor: async () => {
        entered();
        await held;
        return {
          entries: [
            {
              id: 'entry',
              model: [{ role: 'assistant', content: 'A bot reply.', timestamp: 1000 }],
            },
          ],
        };
      },
    });
    f.groups.setBackingChat('g1', 'chef', 'backing');
    const before = f.groups.messages('g1', -1).map((message) => message.id);
    const pending = f.post('Yes.', { entryId: 'backing:entry:0', messageIndex: 0 });
    await Promise.race([
      ready,
      pending.then(() => assert.fail('The group reply completed before its quote read.')),
    ]);
    f.revoke();
    release();
    await assert.rejects(pending, { code: 'operation_denied' });
    assert.deepEqual(
      f.groups.messages('g1', -1).map((message) => message.id),
      before,
    );
    assert.deepEqual(f.events, []);
  },
);

test(
  'membership removed during the final principal check prevents the quoted group write',
  { timeout: 10_000 },
  async (t) => {
    const f = fixture(t);
    let release!: () => void, entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const before = f.groups.messages('g1', -1).map((message) => message.id);
    const pending = f.runner.post({
      groupId: 'g1',
      account: 'owner',
      content: 'Too late.',
      requestId: randomUUID(),
      replyTo: f.target,
      assertCurrent: async () => {
        entered();
        await held;
      },
    });
    await Promise.race([
      ready,
      pending.then(() => assert.fail('The group reply completed before its principal check.')),
    ]);
    f.groups.removeMember('g1', 'owner');
    release();
    await assert.rejects(pending, { code: 'not_found' });
    assert.deepEqual(
      f.groups.messages('g1', -1).map((message) => message.id),
      before,
    );
    assert.deepEqual(f.events, []);
  },
);

test(
  'membership removed during a transcript read shows nothing',
  { timeout: 10_000 },
  async (t) => {
    let release!: () => void, entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const f = fixture(t, {
      monitor: async () => {
        entered();
        await held;
        return { entries: [] };
      },
    });
    f.groups.setBackingChat('g1', 'chef', 'backing');
    const pending = f.runner.transcript('g1', 'owner');
    await Promise.race([
      ready,
      pending.then(() => assert.fail('The transcript completed before its read.')),
    ]);
    f.groups.removeMember('g1', 'owner');
    release();
    await assert.rejects(pending, { message: 'Group not found.' });
  },
);

test('group quote admission requires the exact delivering queue, backing chat and current member', async (t) => {
  const f = fixture(t);
  f.groups.setBackingChat('g1', 'chef', 'backing');
  const quote = await f.runner.quote('g1', 'owner', f.target);
  const message = f.groups.addRequest({
    groupId: 'g1',
    author: 'owner',
    body: 'Compare this.',
    addressed: ['chef'],
    requestId: randomUUID(),
    replyTo: f.target,
    quote,
  }).message;
  const queued = f.groups.nextQueued('g1', 'chef')!;
  assert.equal(
    f.runner.inputForDelivery('backing', `group-${queued.id}`, 'owner'),
    null,
    'queued is not delivering',
  );
  f.groups.markQueue(queued.id, 'delivering');
  assert.deepEqual(
    f.runner.inputForDelivery('backing', `group-${queued.id}`, 'owner')?.quote,
    quote,
  );
  assert.equal(f.runner.inputForDelivery('another-backing', `group-${queued.id}`, 'owner'), null);
  assert.equal(f.runner.inputForDelivery('backing', `group-${queued.id}`, 'account:other'), null);
  assert.equal(f.runner.inputForDelivery('backing', 'group-999999', 'owner'), null);
  f.groups.removeMember('g1', 'owner');
  assert.equal(f.runner.inputForDelivery('backing', `group-${queued.id}`, 'owner'), null);
  assert.deepEqual(f.groups.quoteOf(message.id), quote);
});
