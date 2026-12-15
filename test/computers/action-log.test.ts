import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Cloud } from '../../server/computers/cloud.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { ComputerProvider, ProviderInfo } from '../../server/computers/index.ts';
import type { ProviderReady } from '../../server/computers/provider.ts';
import type { PageExpectation } from '../../workers/protocol/computer-actions.ts';

type Stored = { id: string; state: string; labels?: Record<string, string | undefined> };
type StandInProvider = Omit<ComputerProvider, 'validate' | 'inspect' | 'resume' | 'act'> & {
  validate(id: string | null, options: { deadline: number }): Promise<ProviderReady | void>;
  inspect(id: string | null): Promise<ProviderInfo | null | undefined>;
  resume(id: string | null): Promise<ProviderInfo | null | undefined>;
  act(): Promise<object>;
};
type Step = { type: string; [field: string]: unknown };
type LogRow = Record<string, unknown>;

async function fixture(t: TestContext, profile: 'general' | 'protected' = 'general') {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Ada',
    instructions: 'Test',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Ada');
  const answers: (object | Error)[] = [];
  const states = new Map<string | null, Stored>();
  const provider: StandInProvider = fake<StandInProvider>({
    async list() {
      return [...states.values()];
    },
    async create(options) {
      const info: Stored = { id: 'vm-1', state: 'running', labels: options.labels };
      states.set(info.id, info);
      return info;
    },
    async inspect(id) {
      return states.get(id);
    },
    async validate() {},
    async setTimeout() {},
    async resume(id) {
      return states.get(id);
    },
    async pause() {},
    async snapshot() {
      return { id: 'snap' };
    },
    async act() {
      const next = answers.shift() ?? { ok: true };
      if (next instanceof Error) throw next;
      return next;
    },
  });
  const cloud = new Cloud(store, {
    provider: provider as ComputerProvider,
    config: {
      enabled: true,
      apiKey: 'test-only-not-real',
      budgetMinutes: 600,
      allowedBots: [bot.id],
    },
  });
  cloud.ownerOf = () => 'owner';
  t.after(async () => {
    await cloud.close();
    store.close();
  });
  const lease = (await cloud.acquire({ chatId: 'chat', requestId: 'one', profile })) as {
    jobId: string;
  };
  const step = async (
    action: Step,
    answer: object | Error = { ok: true },
    expect?: PageExpectation,
  ) => {
    answers.push(answer);
    return cloud.act({ chatId: 'chat', jobId: lease.jobId, action, ...(expect ? { expect } : {}) });
  };
  const rows = () =>
    store.db.prepare('SELECT * FROM computer_action_log ORDER BY id').all() as LogRow[];
  return { cloud, bot, store, step, rows, lease, provider };
}

test('each step is one row, written at dispatch and completed at the result, and holds no typed value, command or page body', async (t) => {
  const f = await fixture(t);
  await f.step({
    type: 'browse',
    op: 'open',
    url: 'https://user:pw@www.example.com/reports?q=1#frag',
  });
  await f.step({ type: 'browse', op: 'read' }, { ok: true, text: 'PAGE_BODY_CANARY' });
  await f.step(
    { type: 'browse', op: 'fill', target: 'Email', text: 'TYPED_VALUE_CANARY' },
    { ok: true },
    { url: 'https://www.example.com/form?step=2', control: null, fields: null },
  );
  await f.step({ type: 'type', text: 'KEYSTROKE_CANARY' });
  await f.step({ type: 'shell', command: 'echo COMMAND_CANARY' });
  await f.step({ type: 'click', x: 40, y: 50, button: 'left' }, { ok: false });
  const rows = f.rows();
  assert.deepEqual(
    rows.map((row) => [row.op, row.decision, row.outcome]),
    [
      ['browse.open', 'allowed', 'ok'],
      ['browse.read', 'allowed', 'ok'],
      ['browse.fill', 'allowed', 'ok'],
      ['type', 'allowed', 'ok'],
      ['shell', 'allowed', 'ok'],
      ['click', 'allowed', 'failed'],
    ],
  );
  assert.equal(rows[0]!.host, 'www.example.com');
  assert.equal(rows[0]!.url, 'https://www.example.com/reports?q=1', 'no sign-in, no fragment');
  assert.equal(rows[2]!.target, 'Email');
  assert.equal(rows[2]!.host, 'www.example.com');
  assert.equal(rows[2]!.url, 'https://www.example.com/form?step=2');
  assert.equal(rows[5]!.target, '40,50');
  assert.ok(
    rows.every((row) => row.endedAt !== null && row.actor === 'bot' && row.botId === f.bot.id),
  );
  assert.ok(rows.every((row) => row.chatId === 'chat' && row.jobId === f.lease.jobId));
  const text = JSON.stringify(rows);
  for (const canary of [
    'PAGE_BODY_CANARY',
    'TYPED_VALUE_CANARY',
    'KEYSTROKE_CANARY',
    'COMMAND_CANARY',
  ])
    assert.ok(!text.includes(canary), canary);
});

test('a step that is refused before it runs is a denied row, and a step whose result is lost stays unknown', async (t) => {
  const protectedComputer = await fixture(t, 'protected');
  await assert.rejects(
    protectedComputer.step({ type: 'shell', command: 'ls' }),
    /action_not_permitted/,
  );
  assert.deepEqual(
    protectedComputer.rows().map((row) => [row.op, row.decision, row.outcome, row.reason]),
    [['shell', 'denied', 'failed', 'action_not_permitted']],
  );

  const lost = await fixture(t);
  await assert.rejects(lost.step({ type: 'browse', op: 'read' }, new Error('connection dropped')));
  assert.deepEqual(
    lost.rows().map((row) => [row.op, row.outcome, row.reason]),
    [['browse.read', 'unknown', 'action_outcome_unknown']],
  );
});

test('a bot’s recent steps come back newest first for that bot only, and a crossing read lists only the steps that were not allowed', async (t) => {
  const f = await fixture(t);
  await f.step({ type: 'screenshot' });
  await f.step({ type: 'scroll', direction: 'down', ticks: 2 });
  assert.deepEqual(
    f.cloud.actionsOfBot(f.bot.id, 1).map((row) => row.op),
    ['scroll'],
  );
  assert.deepEqual(f.cloud.actionsOfBot('someone-else'), []);
  assert.deepEqual(f.cloud.actionsCrossing('owner', [f.bot.id]), []);
  f.store.db
    .prepare(
      "INSERT INTO computer_action_log(createdAt,botId,jobId,computerId,profile,actor,op,decision,outcome,revision) VALUES (1,?,'j','c','general','bot','shell','denied','failed',0)",
    )
    .run(f.bot.id);
  assert.deepEqual(
    f.cloud.actionsCrossing('owner', [f.bot.id]).map((row) => row.decision),
    ['denied'],
  );
  assert.deepEqual(f.cloud.actionsCrossing('account:other', [f.bot.id]), []);
});

test('two file reads in the same millisecond are two rows that name their paths, and the refused one ends failed (D-1096)', async (t) => {
  const f = await fixture(t);
  const at = Date.now();
  f.cloud.manager.now = () => at;
  f.provider.readFile = async (_id: string | null, path: unknown) => {
    if (path === 'missing.txt') throw Object.assign(new Error('no file'), { code: 'file_missing' });
    return { name: 'report.bin' };
  };
  const read = (path: string) =>
    f.cloud.readFile({ jobId: f.lease.jobId, chatId: 'chat', account: 'owner', path });
  await read('report.bin');
  await assert.rejects(read('missing.txt'), { code: 'file_missing' });
  assert.deepEqual(
    f.rows().map((row) => [row.op, row.target, row.outcome, row.reason]),
    [
      ['file_read', 'report.bin', 'ok', null],
      ['file_read', 'missing.txt', 'failed', 'file_missing'],
    ],
  );
});

test('a step the person takes in their own session is recorded as theirs', async (t) => {
  const f = await fixture(t);
  const lease = f.cloud.lease(f.lease.jobId, 'chat');
  await f.cloud.manager.act(lease, { type: 'screenshot' }, null, {
    byPerson: true,
    actor: 'person:owner',
  });
  assert.deepEqual(
    f.rows().map((row) => [row.op, row.actor]),
    [['screenshot', 'person:owner']],
  );
});

test('a Chrome restart the host reports is a row of its own at the time it happened, and the bot is not shown it (D-1090)', async (t) => {
  const f = await fixture(t);
  const at = Date.now();
  f.cloud.manager.now = () => at;
  const result = await f.step(
    { type: 'press', keys: ['enter'] },
    { ok: true, restarted: [60_000, 5000] },
  );
  assert.deepEqual(result, { ok: true });
  const rows = f.rows();
  assert.deepEqual(
    rows.map((row) => [row.op, row.actor, row.decision, row.outcome]),
    [
      ['press', 'bot', 'allowed', 'ok'],
      ['browser.restart', 'host', 'allowed', 'ok'],
      ['browser.restart', 'host', 'allowed', 'ok'],
    ],
  );
  assert.deepEqual(
    rows.map((row) => row.createdAt),
    [at, at - 60_000, at - 5000],
  );
});

test('a page that asks for a sign-in marks the computer as needing the person until the bot is on another page or the lease ends (D-1092)', async (t) => {
  const f = await fixture(t);
  const needs = () =>
    (f.cloud.status('chat').jobs as { id: string; needsYou?: boolean }[]).find(
      (job) => job.id === f.lease.jobId,
    )?.needsYou;
  assert.equal(needs(), undefined);
  const signIn = (await f.step(
    { type: 'browse', op: 'read' },
    { ok: true, op: 'read', url: 'https://bank.example/login', signIn: true },
  )) as { needs?: string; note?: string };
  assert.equal(signIn.needs, 'needs_human_login');
  assert.match(signIn.note ?? '', /Do not guess a password/);
  assert.equal(needs(), true);
  await f.step({ type: 'screenshot' }, { mimeType: 'image/png', data: 'AAAA' });
  assert.equal(needs(), true, 'a screenshot says nothing about the page’s form');
  const page = (await f.step(
    { type: 'browse', op: 'read' },
    { ok: true, op: 'read', url: 'https://bank.example/home' },
  )) as { needs?: string };
  assert.equal(page.needs, undefined);
  assert.equal(needs(), undefined);
  await f.step(
    { type: 'browse', op: 'read' },
    { ok: true, op: 'read', url: 'https://bank.example/login', signIn: true },
  );
  assert.equal(needs(), true);
  await f.cloud.release({ chatId: 'chat', jobId: f.lease.jobId, status: 'completed' });
  assert.equal(needs(), undefined);
});
