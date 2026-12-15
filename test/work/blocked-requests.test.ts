import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Continuations } from '../../server/work/continuations.ts';
import { BlockedRequests } from '../../server/work/blocked-requests.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { BlockTarget } from '../../server/work/index.ts';

type Submitted = Parameters<Continuations['submit']>;
type Probe = {
  c: Continuations;
  blocked: BlockedRequests;
  state: { now: number; cleared: boolean; current: boolean };
};
type FixtureOptions = {
  busy?: (probe: Probe) => boolean | Promise<boolean>;
  submit?: (args: Submitted) => unknown;
};

function fixture(t: TestContext, { busy = async () => false, submit }: FixtureOptions = {}) {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Recovery fixture',
    instructions: 'Synthetic only.',
    provider: 'fixture',
    model: 'fixture',
  });
  const chatId = 'recovery-chat';
  store.db
    .prepare('INSERT INTO chats VALUES (?,?,?,?,?,?,?)')
    .run(chatId, bot.id, 'Synthetic', null, chatId, '[]', new Date().toISOString());
  const run = store.beginRun(chatId, 'original-request')!;
  const state = { now: Date.now(), cleared: false, current: true };
  const calls: Submitted[] = [];
  let c!: Continuations, blocked!: BlockedRequests;
  const boot = () => {
    c = new Continuations(store, fake<ConstructorParameters<typeof Continuations>[1]>({}), {
      busy: () => busy({ c, blocked, state }),
      isTask: () => true,
      submit: async (...args) => {
        blocked.assertDelivery(args[2].slice('action-result-blocked-'.length), args[0], args[3]);
        calls.push(args);
        await submit?.(args);
      },
    });
    clearInterval(c.timer);
    blocked = new BlockedRequests(store, c, {
      capture: () => ({ account: 'owner', scope: 'private-owner' }),
      current: () => state.current,
      ready: () => state.cleared,
      now: () => state.now,
    });
    c.resolveExternal = (kind, id) => blocked.resolve(id);
  };
  boot();
  t.after(async () => {
    await c.close();
    store.close();
  });
  const target = fake<BlockTarget>({
    kind: 'connector',
    workerId: 'owner-mac',
    email: 'owner@example.com',
    service: 'drive',
  });
  const id = blocked.watch(chatId, run, target);
  store.finishRun(run.id, 'completed');
  return {
    store,
    run,
    state,
    calls,
    id,
    target,
    get c() {
      return c;
    },
    get blocked() {
      return blocked;
    },
    restart: async () => {
      await c.close();
      boot();
    },
    row: () =>
      store.db
        .prepare("SELECT * FROM action_continuations WHERE kind='blocked' AND referenceId=?")
        .get(id) as { status: string; deadline: number },
  };
}

test('clearing a blocker resumes its original request once after restart, using one stable admission key', async (t) => {
  let attempts = 0;
  const f = fixture(t, {
    submit: () => {
      if (++attempts === 1) throw new Error('Admission interrupted.');
    },
  });
  await f.c.tick();
  assert.equal(f.calls.length, 0);
  await f.restart();
  f.state.cleared = true;
  await f.c.tick();
  assert.equal(f.row().status, 'submitting');
  await f.restart();
  await f.c.tick();
  assert.equal(f.row().status, 'delivered');
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0]![2], f.calls[1]![2]);
  assert.equal(f.calls[1]![3].rootRunId, f.run.rootRunId);
  assert.equal(
    f.calls[1]![3].deadline,
    undefined,
    'the resumed slice receives its own slice budget',
  );
  assert.match(f.calls[1]![1], /Deliver the actual result/);
  await f.c.tick();
  assert.equal(f.calls.length, 2);
});

test('Stop, changed access and the seven-day boundary prevent recovery even for a task root', async (t) => {
  for (const mode of ['stop', 'access', 'expiry'])
    await t.test(mode, async (t) => {
      const f = fixture(t, {
        busy: ({ c, state }) => {
          if (mode === 'stop') c.cancelChat('recovery-chat');
          if (mode === 'access') state.current = false;
          if (mode === 'expiry') state.now += 7 * 24 * 60 * 60_000;
          return false;
        },
      });
      f.state.cleared = true;
      await f.c.tick();
      await f.restart();
      await f.c.tick();
      assert.equal(f.calls.length, 0);
      assert.equal(f.c.open(f.run.rootRunId), false);
    });
});
