import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Privacy } from '../../server/access/index.ts';
import { Doctor } from '../../server/doctor/doctor.ts';
import { WORKSPACE_OWNER } from '../../server/access/index.ts';
import type { TestContext } from 'node:test';

const T0 = 1_700_000_000_000;
const NEVER = () => {
  throw new Error('The hand-off rule must not retry or read a model.');
};

function world(t: TestContext) {
  const store = new Store(':memory:'),
    privacy = new Privacy(store);
  const clock = { t: T0 + 10_000_000 };
  const changes: [string | null, string][] = [];
  const doctor = new Doctor(store, {
    retryTurn: NEVER,
    retryState: () => null,
    staleMessage: 'stale',
    requesters: null,
    privacy,
    groups: null,
    busy: NEVER,
    piStorage: { submissionByRequest: NEVER },
    ctx: null,
    failures: () => null,
    changed: (chatId, account) => changes.push([chatId, account]),
    now: () => clock.t,
    tickMs: 3_600_000,
    scanMs: 3_600_000,
  });
  let n = 0,
    seq = 0;
  t.after(async () => {
    await doctor.close();
    store.close();
  });
  const bot = (name: string, account = WORKSPACE_OWNER) => {
    const made = store.createBot({
      name: `${name} ${++seq}`,
      instructions: 'Help',
      provider: 'test',
      model: 'test',
    });
    privacy.recordBot(made.id, account);
    return made;
  };
  const w = {
    store,
    privacy,
    doctor,
    clock,
    changes,
    bot,
    root(botId: string, account = WORKSPACE_OWNER) {
      const id = `root-${++n}`;
      store.addChat(id, botId, id);
      privacy.recordChat(id, account);
      return id;
    },
    handoff(parentId: string, botId: string) {
      const id = `hand-${++n}`;
      store.addChat(id, botId, id, parentId);
      return id;
    },
    run(chatId: string, status: string, created: number, id = `run-${++n}`) {
      const root = store.chat(chatId).parentId ? `root-run-of-${id}` : id;
      store.db
        .prepare('INSERT INTO runs VALUES (?,?,?,?,?,?,?)')
        .run(id, chatId, `req-${id}`, root, created + 600_000, status, created);
      return id;
    },
  };
  return w;
}
type World = ReturnType<typeof world>;
type Bot = ReturnType<World['bot']>;
function failedHandoff(
  w: World,
  {
    sender = w.bot('Sender'),
    target = w.bot('Target'),
    account = WORKSPACE_OWNER,
    fail = true,
  }: { sender?: Bot; target?: Bot; account?: string; fail?: boolean } = {},
) {
  const one = w.root(sender.id, account),
    two = w.root(sender.id, account);
  const failedChat = w.handoff(one, target.id),
    laterChat = w.handoff(two, target.id);
  const failedRun = fail ? w.run(failedChat, 'failed', T0 + 1000) : null;
  return { sender, target, one, two, failedChat, laterChat, failedRun };
}

test('a conversation the owner can’t see shows the bot and the reason, with no chat, run or replacement id', async (t) => {
  const w = world(t);
  const account = 'account:naledi';
  const failed = failedHandoff(w, {
    account,
    sender: w.bot('Sender', account),
    target: w.bot('Target', account),
  });
  const laterRun = w.run(failed.laterChat, 'completed', T0 + 5000);
  w.doctor.supersedeHandoffs();
  const id = failed.failedRun!;
  const { case: view, events } = w.doctor.detail(WORKSPACE_OWNER, w.doctor.refOf(id));
  assert.equal(view.private, true);
  assert.equal(view.chat, null);
  const text = JSON.stringify({ view, events, page: w.doctor.overview(WORKSPACE_OWNER) });
  for (const secret of [failed.failedChat, failed.laterChat, laterRun, failed.one, id])
    assert.ok(!text.includes(secret), `${secret} leaked`);
  assert.ok(
    events.some(
      (event: { type: string; reason?: unknown }) =>
        event.type === 'superseded' && event.reason === 'later_handoff',
    ),
  );
  const own = (
    w.doctor.detail(account, w.doctor.refOf(id)).events as { type: string; by?: string }[]
  ).find((event) => event.type === 'superseded');
  assert.equal(own!.by, failed.laterChat);
});
