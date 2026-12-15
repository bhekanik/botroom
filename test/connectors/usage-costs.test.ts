import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { Costs } from '../../server/spend/costs.ts';
import { CostBudgets, budgetState, usdToMicros } from '../../server/spend/cost-budgets.ts';
import {
  usageReport,
  monthRange,
  localMidnight,
  currentMonthStart,
  todayStart,
  localDay,
} from '../../server/spend/usage-report.ts';
import { recordModelUsage } from '../../server/models/metered-models.ts';
import { ComputerManager } from '../../server/computers/manager.ts';
import { E2B_MICROS_PER_SECOND } from '../../server/computers/e2b.ts';
import { Cloud } from '../../server/computers/cloud.ts';
import { Store } from '../../server/store/store.ts';
import { OpenRouter } from '../../server/models/openrouter.ts';
import { v1 } from '../support/v1-data.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import { parseUsage } from '../../contracts/generated/client.generated.mjs';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { ComputerProvider } from '../../server/computers/index.ts';
import type { Access } from '../../server/access/index.ts';

type Row = { [column: string]: string | number | null; quantity: string; meta: string };
type Leased = Extract<Awaited<ReturnType<Cloud['acquire']>>, { jobId: string }>;

const SECRET = 'Private words the ledger must never hold';
const usage = {
  input: 1200,
  output: 300,
  cacheRead: 50,
  cacheWrite: 0,
  totalTokens: 1550,
  cost: { total: 0.0042 },
};
const reply = (text: string) =>
  fake<AssistantMessage>({
    role: 'assistant',
    stopReason: 'stop',
    content: [{ type: 'text', text }],
    usage,
  });
const allRows = (db: DatabaseSync) =>
  db.prepare('SELECT * FROM cost_events ORDER BY at, id').all() as Row[];

test('an OpenRouter response is metered at its reported price; an empty usage records nothing', () => {
  const db = new DatabaseSync(':memory:'),
    costs = new Costs(db);
  recordModelUsage(costs, {
    who: { account: 'owner', botId: 'b', chatId: 'c', runId: 'r' },
    model: { provider: 'openrouter', id: 'x/y' },
    message: reply('hi'),
    kind: 'dreaming',
  });
  recordModelUsage(costs, {
    who: null,
    model: { provider: 'openai', id: 'm' },
    message: fake<AssistantMessage>({ usage: { input: 0, output: 0 } }),
    kind: 'dreaming',
  });
  recordModelUsage(costs, {
    who: null,
    model: { provider: 'openai', id: 'm' },
    message: fake<AssistantMessage>({ stopReason: 'error' }),
    kind: 'dreaming',
  });
  const rows = allRows(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.pricing, 'metered');
  assert.equal(rows[0]!.amountMicros, 4200);
  assert.equal(rows[0]!.source, 'openrouter');
});

function provider(billing: ComputerProvider['billing']) {
  const states = new Map<string, { id: string; state: string; labels: Record<string, string> }>();
  return {
    billing,
    async list() {
      return [...states.values()];
    },
    async create({ labels }: { labels: Record<string, string> }) {
      const info = { id: `vm-${states.size}`, state: 'running', labels };
      states.set(info.id, info);
      return info;
    },
    async inspect(id: string) {
      return states.get(id);
    },
    async validate() {},
    async setTimeout() {},
    async resume(id: string) {
      states.get(id)!.state = 'running';
      return states.get(id);
    },
    async pause(id: string) {
      states.get(id)!.state = 'paused';
    },
    async snapshot() {
      return { id: 'snapshot' };
    },
    async act() {
      return { ok: true };
    },
    startsPersonDesktop() {
      return true;
    },
  } as unknown as ComputerProvider;
}
function cloudFixture(t: TestContext, billing: ComputerProvider['billing']) {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Computer bot',
    instructions: 'Test',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Computer');
  const second = store.createBot({
    name: 'Second',
    instructions: 'x',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat-2', second.id, 'Second computer');
  const cloud = new Cloud(store, {
    provider: provider(billing),
    config: {
      enabled: true,
      apiKey: 'test-only-not-real',
      budgetMinutes: 600,
      allowedBots: [bot.id, second.id],
    },
  });
  let clock = Date.UTC(2026, 10, 4, 12);
  cloud.manager.now = () => clock;
  const costs = new Costs(store.db, { now: () => clock }),
    budgets = new CostBudgets(store.db, { now: () => clock });
  Object.assign(cloud, { costs, budgets, periodStart: () => Date.UTC(2026, 10, 1) });
  t.after(async () => {
    await cloud.close();
    store.close();
  });
  return {
    cloud,
    store,
    bot,
    costs,
    budgets,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

test('cloud computer time is metered at the documented E2B rate, a minute at a time, then the remainder', async (t) => {
  const f = cloudFixture(t, { source: 'cloud_computer', microsPerSecond: E2B_MICROS_PER_SECOND });
  const lease = (await f.cloud.acquire({
    chatId: 'chat',
    requestId: 'one',
    owner: true,
    account: 'account:b',
  })) as Leased;
  assert.equal(lease.status, 'leased');
  f.advance(90_000);
  f.cloud.manager.account();
  f.advance(15_000);
  await f.cloud.release({ chatId: 'chat', jobId: lease.jobId, owner: true });
  f.cloud.manager.account();
  const rows = allRows(f.store.db);
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((r) => JSON.parse(r.quantity).seconds),
    [90, 15],
  );
  for (const row of rows) {
    assert.equal(row.source, 'cloud_computer');
    assert.equal(row.kind, 'computer_time');
    assert.equal(row.pricing, 'metered');
    assert.equal(row.account, 'account:b');
    assert.equal(row.botId, f.bot.id);
    assert.equal(row.chatId, 'chat');
  }
  assert.deepEqual(
    rows.map((r) => r.amountMicros),
    [90 * 46, 15 * 46],
  );
  f.cloud.manager.account();
  assert.equal(allRows(f.store.db).length, 2);
});

test('a cloud computer cap stops a lease before it starts, counting running time and the new lease in full', async (t) => {
  const f = cloudFixture(t, { source: 'cloud_computer', microsPerSecond: E2B_MICROS_PER_SECOND });
  f.costs.record({
    account: 'owner',
    source: 'cloud_computer',
    kind: 'computer_time',
    resource: 'e2b/desktop',
    quantity: { seconds: 1 },
    amountMicros: 950_000,
    pricing: 'metered',
    at: Date.UTC(2026, 10, 2),
  });
  f.budgets.setCap('owner', 'cloud_computer', 1);
  const refused = await f.cloud.acquire({ chatId: 'chat', requestId: 'one', owner: true });
  assert.equal(refused.status, 'waiting_resource');
  assert.match((refused as { reason: string }).reason, /Monthly cloud computer limit reached/);
  f.budgets.setCap('owner', 'cloud_computer', 2);
  f.budgets.setCap('account:b', 'cloud_computer', 0.01);
  const lease = await f.cloud.acquire({ chatId: 'chat', requestId: 'two', owner: true });
  assert.equal(lease.status, 'leased', 'another account’s cap does not stop the owner');
  const held = f.cloud.pendingMicros('owner');
  assert.ok(held > 0);
  f.budgets.setCap('owner', 'cloud_computer', Math.ceil((950_000 + held * 1.5) / 10_000) / 100);
  const second = await f.cloud.acquire({ chatId: 'chat-2', requestId: 'three', owner: true });
  assert.equal(second.status, 'waiting_resource');
  assert.match((second as { reason: string }).reason, /Monthly cloud computer limit reached/);
});

test('the overall limit stops a cloud lease on other sources’ spend, and a running computer holds room for the rest (D-UI-281)', async (t) => {
  const f = cloudFixture(t, { source: 'cloud_computer', microsPerSecond: E2B_MICROS_PER_SECOND });
  Object.assign(f.budgets, { costs: f.costs, periodStart: () => Date.UTC(2026, 10, 1) });
  f.budgets.track('cloud_computer', (account) => f.cloud.pendingMicros(account));
  f.costs.record({
    account: 'owner',
    source: 'openrouter',
    kind: 'conversation',
    resource: 'openrouter/x',
    quantity: {},
    amountMicros: 950_000,
    pricing: 'metered',
    at: Date.UTC(2026, 10, 2),
  });
  f.budgets.setOverall('owner', 1);
  const refused = await f.cloud.acquire({ chatId: 'chat', requestId: 'one', owner: true });
  assert.equal(refused.status, 'waiting_resource');
  assert.match(
    (refused as { reason: string }).reason,
    /^Your overall monthly limit of \$1\.00 is used up\./,
  );
  f.budgets.setOverall('owner', 2);
  const lease = (await f.cloud.acquire({
    chatId: 'chat',
    requestId: 'two',
    owner: true,
  })) as Leased;
  assert.equal(lease.status, 'leased');
  const held = f.budgets.overallSpend('owner').reservedMicros;
  assert.ok(held > 0, 'the running lease’s remaining time counts against every other source');
  assert.throws(
    () => f.budgets.assertOverall('owner', 2_000_000 - 950_000 - held + 1),
    /overall monthly limit of \$2\.00/,
  );
  assert.equal(
    f.budgets.overallSpend('account:b').reservedMicros,
    0,
    'another account’s computer is its own',
  );
  await f.cloud.release({ chatId: 'chat', jobId: lease.jobId, owner: true });
});

test('caps: 80% warns, 100% stops; limits are validated like OpenRouter’s', () => {
  assert.equal(budgetState(799_999, 1_000_000), 'ok');
  assert.equal(budgetState(800_000, 1_000_000), 'warning');
  assert.equal(budgetState(1_000_000, 1_000_000), 'reached');
  assert.equal(budgetState(5, null), 'ok');
  for (const bad of [0, -1, '5', Number.NaN, 100_001, 0.001])
    assert.throws(() => usdToMicros(bad), /Set a monthly limit/);
  const budgets = new CostBudgets(new DatabaseSync(':memory:'));
  assert.throws(
    () => budgets.setCap('owner', 'openrouter', 5),
    /metered source/,
    'OpenRouter keeps its own cap',
  );
  assert.throws(() => budgets.setCap('owner', 'subscription_model', 5), /metered source/);
  assert.equal(budgets.setCap('owner', 'cloud_computer', null), null);
});

test('the OpenRouter cap counts the workspace timezone’s month when the runtime supplies it', () => {
  const db = new DatabaseSync(':memory:'),
    now = Date.UTC(2026, 10, 4);
  const costs = new Costs(db, { now: () => now });
  costs.record({
    account: 'owner',
    source: 'openrouter',
    kind: 'conversation',
    resource: 'openrouter/x',
    quantity: { inputTokens: 1 },
    amountMicros: 500,
    pricing: 'metered',
    at: Date.UTC(2026, 9, 31, 12),
  });
  const keys = fake<ConstructorParameters<typeof OpenRouter>[0]['keys']>({
    status: () => ({ connected: false }),
    keyId: () => null,
  });
  const utc = new OpenRouter({ db, keys, costs, catalog: () => [], now: () => now });
  const auckland = new OpenRouter({
    db,
    keys,
    costs,
    catalog: () => [],
    now: () => now,
    periodStart: () => currentMonthStart(now, 'Pacific/Auckland'),
  });
  assert.equal(utc.spend('owner').amountMicros, 0);
  assert.equal(auckland.spend('owner').amountMicros, 500);
});

function firstInstantOfDay(key: string, timeZone: string, around: number) {
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  for (let at = around - 30 * 3_600_000; at <= around + 30 * 3_600_000; at += 900_000) {
    if (day.format(at) !== key) continue;
    let first = at;
    while (day.format(first - 60_000) === key) first -= 60_000;
    return first;
  }
  throw new Error(`no instant on ${key} in ${timeZone}`);
}
test('a day starts at its first instant, including when a clock change skips midnight (N6)', () => {
  assert.equal(localMidnight(2026, 8, 6, 'America/Santiago'), Date.UTC(2026, 8, 6, 4));
  assert.equal(localMidnight(2026, 2, 8, 'America/Havana'), Date.UTC(2026, 2, 8, 5));
  assert.equal(localMidnight(2018, 10, 4, 'America/Sao_Paulo'), Date.UTC(2018, 10, 4, 3));
  const santiago = monthRange('2026-09', 'America/Santiago');
  assert.equal(santiago.days[5]!.to - santiago.days[5]!.from, 23 * 3_600_000);
  assert.equal(santiago.days[4]!.to, santiago.days[5]!.from);
  assert.equal(localDay(santiago.days[5]!.from, 'America/Santiago'), '2026-09-06');
  assert.equal(localDay(santiago.days[5]!.from - 60_000, 'America/Santiago'), '2026-09-05');
  assert.equal(
    localMidnight(2026, 3, 5, 'America/Santiago'),
    firstInstantOfDay('2026-04-05', 'America/Santiago', Date.UTC(2026, 3, 5, 3)),
  );
  for (const timeZone of [
    'America/Santiago',
    'America/Havana',
    'America/Sao_Paulo',
    'America/Asuncion',
    'Asia/Beirut',
    'Africa/Cairo',
    'Australia/Lord_Howe',
    'Pacific/Chatham',
    'Asia/Kolkata',
    'America/New_York',
    'Europe/London',
  ]) {
    for (const year of [2018, 2026])
      for (let m = 0; m < 12; m++) {
        const { days } = monthRange(`${year}-${String(m + 1).padStart(2, '0')}`, timeZone);
        for (const d of days)
          assert.equal(d.from, firstInstantOfDay(d.key, timeZone, d.from), `${timeZone} ${d.key}`);
      }
  }
});

function ledger(now: number) {
  const db = new DatabaseSync(':memory:');
  return {
    db,
    costs: new Costs(db, { now: () => now }),
    budgets: new CostBudgets(db, { now: () => now }),
  };
}
const ev = (overrides: Partial<Parameters<Costs['record']>[0]>) => ({
  account: 'owner',
  source: 'subscription_model',
  kind: 'conversation',
  resource: 'openai-codex/gpt-6-luna',
  quantity: { inputTokens: 100, outputTokens: 50 },
  pricing: 'included_in_subscription',
  ...overrides,
});

test('the report: totals, deltas against the same stretch of last month, days, bots, jobs, plans and top runs', () => {
  const now = Date.UTC(2026, 10, 10, 12);
  const { costs, budgets } = ledger(now);
  const zone = 'Pacific/Auckland';
  costs.record(ev({ at: Date.UTC(2026, 9, 31, 12), botId: 'a', chatId: 'c1', runId: 'r1' }));
  costs.record(
    ev({
      at: Date.UTC(2026, 10, 2),
      source: 'openrouter',
      resource: 'openrouter/anthropic/claude-haiku-5.5',
      amountMicros: 9000,
      pricing: 'metered',
      botId: 'b',
      chatId: 'c2',
      runId: 'r2',
    }),
  );
  costs.record(
    ev({
      at: Date.UTC(2026, 10, 3),
      source: 'native_agent',
      kind: 'native_session',
      resource: 'claude/default',
      quantity: {},
      meta: { engine: 'claude', usageReported: false },
      botId: 'a',
      chatId: 'c1',
      runId: 'r3',
    }),
  );
  costs.record(
    ev({
      at: Date.UTC(2026, 10, 3),
      source: 'native_agent',
      kind: 'native_session',
      resource: 'codex/gpt-6',
      quantity: { inputTokens: 1000 },
      meta: { engine: 'codex', usageReported: true },
      botId: 'a',
      chatId: 'c1',
      runId: 'r3',
    }),
  );
  costs.record(
    ev({
      at: Date.UTC(2026, 10, 4),
      source: 'cloud_computer',
      kind: 'computer_time',
      resource: 'e2b/desktop',
      quantity: { seconds: 120 },
      amountMicros: 5520,
      pricing: 'metered',
      botId: 'b',
      chatId: 'c2',
      runId: 'r2',
    }),
  );
  assert.throws(() => costs.record(ev({ kind: 'naming' })), /Cost kind/);
  const other = new Costs(new DatabaseSync(':memory:'));
  other.record(ev({ at: Date.UTC(2026, 10, 4), kind: 'dreaming', botId: 'a', chatId: 'c1' }));
  const past = { ...allRows(other.db)[0]!, kind: 'naming' } as Record<string, SQLInputValue>;
  costs.db
    .prepare(
      `INSERT INTO cost_events(${Object.keys(past).join()}) VALUES (${Object.keys(past)
        .map(() => '?')
        .join()})`,
    )
    .run(...Object.values(past));
  costs.record(
    ev({ at: Date.UTC(2026, 10, 5), kind: 'compaction', botId: 'a', chatId: 'c1', runId: 'r4' }),
  );
  costs.record(
    ev({
      at: Date.UTC(2026, 9, 3),
      source: 'openrouter',
      resource: 'openrouter/x',
      amountMicros: 3000,
      pricing: 'metered',
    }),
  );
  costs.record(
    ev({
      at: Date.UTC(2026, 9, 20),
      source: 'openrouter',
      resource: 'openrouter/x',
      amountMicros: 999_999,
      pricing: 'metered',
    }),
  );
  costs.record(
    ev({
      account: 'account:b',
      at: Date.UTC(2026, 10, 5),
      source: 'openrouter',
      resource: 'openrouter/x',
      amountMicros: 77_000,
      pricing: 'metered',
      botId: 'a',
      chatId: 'cb',
      runId: 'rb',
    }),
  );
  const report = usageReport({
    costs,
    budgets,
    account: 'owner',
    owner: true,
    timezone: zone,
    now,
    caps: { openrouterCap: () => 10_000, cloudMetered: true },
  });
  assert.equal(report.month, '2026-11');
  assert.equal(report.today, '2026-11-11');
  assert.equal(report.comparedTo, 'same_time_last_month');
  assert.equal(report.totals.moneyMicros, 9000 + 5520);
  assert.equal(report.totals.tokens, 150 + 150 + 1000 + 150 + 150 + 0);
  assert.equal(report.totals.computerSeconds, 120);
  assert.equal(report.previous.moneyMicros, 3000, 'compared with 1–11 October only');
  assert.equal(report.daily[0]!.day, '2026-11-01');
  assert.equal(report.daily[0]!.tokens.subscription_model, 150, 'counted on the local day');
  assert.equal(
    report.daily[1]!.money.openrouter,
    9000,
    '2 November 00:00 UTC is 13:00 on the 2nd in Auckland',
  );
  assert.deepEqual(
    report.plans.map((p) => [p.id, p.tokens, p.unreported]),
    [
      ['chatgpt', 450, 0],
      ['codex', 1000, 0],
      ['claude', 0, 1],
    ],
  );
  assert.deepEqual(
    report.bots.map((b) => [b.botId, b.amountMicros]),
    [
      ['b', 14520],
      ['a', 0],
    ],
  );
  assert.equal(report.bots[0]!.model, 'anthropic/claude-haiku-5.5');
  assert.deepEqual(
    report.jobs.map((j) => j.job),
    ['conversation', 'compaction', 'naming', 'coding_agents', 'computer_time'],
  );
  assert.equal(
    report.jobs.find((j) => j.job === 'compaction')!.tokens,
    150,
    'compaction is its own operation kind, not part of conversation',
  );
  assert.equal(report.jobs.find((j) => j.job === 'coding_agents')!.unreported, 1);
  assert.equal(report.topRuns[0]!.runId, 'r2');
  assert.equal(report.topRuns[0]!.amountMicros, 14520);
  assert.equal(report.topRuns[0]!.chatId, 'c2');
  assert.ok(report.topRuns.every((run) => run.runId !== 'rb'));
  assert.deepEqual(
    report.budgets.map((b) => [b.source, b.spentMicros, b.state]),
    [
      ['openrouter', 9000, 'warning'],
      ['cloud_computer', 5520, 'ok'],
    ],
  );
  assert.equal(
    report.workspace!.moneyMicros,
    9000 + 5520 + 77_000,
    'the owner sees the workspace total',
  );
  const partner = usageReport({
    costs,
    budgets,
    account: 'account:b',
    owner: false,
    timezone: zone,
    now,
  });
  assert.equal(partner.totals.moneyMicros, 77_000);
  assert.equal(partner.workspace, null);
  assert.deepEqual(partner.fixed, []);
  assert.ok(partner.bots.every((bot) => bot.amountMicros === 77_000));
});

test('fixed costs: pro-rated per day, exact over a full month, only days that have begun, removable without rewriting history', () => {
  const zone = 'UTC';
  let now = Date.UTC(2026, 10, 10, 12);
  const { db, costs } = ledger(now);
  const budgets = new CostBudgets(db, { now: () => now });
  const server = budgets.addFixed(
    'owner',
    { name: 'Server', monthlyUsd: 10 },
    Date.UTC(2026, 9, 1),
  );
  assert.throws(() => budgets.addFixed('owner', { name: '', monthlyUsd: 5 }, 0), /Name/);
  assert.throws(
    () => budgets.addFixed('owner', { name: 'Domain', monthlyUsd: 0 }, 0),
    /monthly amount/,
  );
  const october = usageReport({
    costs,
    budgets,
    account: 'owner',
    owner: true,
    month: '2026-10',
    timezone: zone,
    now,
  });
  assert.equal(october.totals.moneyMicros, 10_000_000, 'a full month sums exactly');
  assert.equal(october.daily[0]!.money.manual, 322_581);
  assert.equal(october.daily[30]!.money.manual, 322_580);
  const november = usageReport({
    costs,
    budgets,
    account: 'owner',
    owner: true,
    timezone: zone,
    now,
  });
  assert.equal(
    november.totals.moneyMicros,
    333_333 * 10 + 10,
    'ten days of November so far, the remainder on the first days',
  );
  assert.equal(november.daily[10]!.money.manual, 0, 'future days are empty');
  assert.equal(
    november.jobs.find((j) => j.job === 'fixed')!.amountMicros,
    november.totals.moneyMicros,
  );
  now = Date.UTC(2026, 10, 20, 12);
  budgets.removeFixed('owner', server, todayStart(now, zone));
  const later = usageReport({
    costs,
    budgets,
    account: 'owner',
    owner: true,
    timezone: zone,
    now: Date.UTC(2026, 10, 25),
  });
  assert.equal(
    later.totals.moneyMicros,
    333_333 * 20 + 10,
    'counted through the day it was removed',
  );
  assert.equal(
    usageReport({
      costs,
      budgets,
      account: 'owner',
      owner: true,
      month: '2026-10',
      timezone: zone,
      now,
    }).totals.moneyMicros,
    10_000_000,
  );
  const typo = budgets.addFixed('owner', { name: 'Typo', monthlyUsd: 500 }, todayStart(now, zone));
  budgets.removeFixed('owner', typo, todayStart(now, zone));
  assert.equal(
    usageReport({ costs, budgets, account: 'owner', owner: true, timezone: zone, now }).totals
      .moneyMicros,
    333_333 * 20 + 10,
  );
  assert.throws(() => budgets.removeFixed('account:b', typo, 0), /isn’t yours/);
  assert.equal(
    usageReport({ costs, budgets, account: 'account:b', owner: false, timezone: zone, now }).totals
      .moneyMicros,
    0,
  );
});

test('over HTTP: each person sees only their own usage and run costs; fixed costs are the owner’s; caps go through one route', async (t) => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { once } = await import('node:events');
  const { randomUUID } = await import('node:crypto');
  const { BACKGROUND_CONTEXT: ctx } = await import('@earendil-works/chord/context');
  const { createModels } = await import('@earendil-works/pi-ai/models');
  const { openaiProvider } = await import('@earendil-works/pi-ai/providers/openai');
  const { createAssistantMessageEventStream } =
    await import('@earendil-works/pi-ai/utils/event-stream');
  const { createRuntime } = await import('../../server/runtime/compose.ts');
  const { createHttpServer } = await import('../../server/entry/http-server.ts');
  const models = createModels();
  models.setProvider(openaiProvider());
  let providerCalls = 0;
  models.streamSimple = (model) => {
    providerCalls++;
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Done.' }],
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1000,
        output: 200,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 1200,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-usage-'));
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted', input: ['text'] }],
  });
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const as = (who: string) => ({
    get: async (path: string) => {
      const res = await viaV1(url, path, { headers: { 'x-test-account': who } });
      return { status: res.status, body: v1(path, await res.json()) };
    },
    post: async (path: string, body: unknown) => {
      const res = await viaV1(url, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': who },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: v1(path, await res.json()) };
    },
  });
  const owner = as('bk'),
    partner = as('b-account');
  const bot = runtime.createBot({ name: 'Helper' });
  const chat = await runtime.createChat(bot.id, 'Owner chat');
  runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(bot.id, 'account:b-account', Date.now());
  const partnerChat = await runtime.createChat(bot.id, 'Partner chat', null, 'account:b-account');
  await (
    await runtime.submit(chat.id, SECRET, randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
  await (
    await runtime.submit(partnerChat.id, 'second', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'account:b-account',
    })
  ).wait(ctx);

  const mine = (await owner.get('/api/v1/usage')).body,
    theirs = (await partner.get('/api/v1/usage')).body;
  parseUsage(mine);
  parseUsage(theirs);
  for (const person of [owner, partner]) {
    const historical = parseUsage(
      (await person.get(`/api/v1/usage?month=${mine.previousMonth}`)).body,
    );
    assert.equal(historical.today, null);
    assert.equal(historical.comparedTo, 'last_month');
    assert.equal(historical.currentMonth, mine.month);
    if (person === partner) {
      assert.equal(historical.workspace, null);
      assert.deepEqual(historical.fixed, []);
      assert.deepEqual(historical.householdUse, []);
    }
  }
  assert.equal(providerCalls, 2, 'the two foreground turns make no background calls');
  assert.deepEqual(
    mine.jobs.map((j: { job: string; tokens: number }) => [j.job, j.tokens]),
    [['conversation', 1200]],
  );
  assert.deepEqual(
    theirs.jobs.map((j: { job: string; tokens: number }) => [j.job, j.tokens]),
    [['conversation', 1200]],
  );
  assert.equal(mine.totals.tokens, 1200);
  assert.equal(theirs.totals.tokens, 1200);
  assert.equal(mine.bots[0].botId, bot.id);
  assert.equal(mine.plans[0].tokens, 1200);
  assert.equal(mine.workspace.tokens, 2400, 'the owner sees the workspace total');
  assert.equal(theirs.workspace, null, 'nobody else does');
  const ownerRuns = (await owner.get(`/api/state?chat=${chat.id}`)).body.runCosts,
    partnerRuns = (await partner.get(`/api/state?chat=${partnerChat.id}`)).body.runCosts;
  assert.equal(ownerRuns.length, 1);
  assert.equal(partnerRuns.length, 1);
  assert.notEqual(ownerRuns[0].runId, partnerRuns[0].runId);
  assert.equal(ownerRuns[0].tokens, 1200);
  assert.equal(ownerRuns[0].amountMicros, null, 'subscription runs have no money amount');

  assert.equal(
    (await partner.post('/api/v1/fixed-costs', { name: 'Server', monthlyUsd: 12 })).status,
    403,
  );
  const added = await owner.post('/api/v1/fixed-costs', { name: 'Server', monthlyUsd: 12 });
  assert.equal(added.status, 200);
  assert.equal(added.body.fixed[0].name, 'Server');
  assert.ok(added.body.totals.moneyMicros > 0);
  assert.equal((await partner.get('/api/v1/usage')).body.totals.moneyMicros, 0);
  assert.equal(
    (await partner.post(`/api/v1/fixed-costs/${added.body.fixed[0].id}/remove`, {})).status,
    403,
  );
  assert.equal(
    (await owner.post(`/api/v1/fixed-costs/${added.body.fixed[0].id}/remove`, {})).body.fixed
      .length,
    0,
  );

  assert.equal(
    (await owner.post('/api/v1/budgets', { source: 'cloud_computer', monthlyUsd: 5 })).status,
    200,
  );
  assert.equal(runtime.budgets.cap('owner', 'cloud_computer'), 5_000_000);
  assert.equal(runtime.budgets.cap('account:b-account', 'cloud_computer'), null);
  assert.equal(
    (
      await owner.post('/api/v1/budgets', {
        source: 'cloud_computer',
        monthlyUsd: 5,
        account: 'account:b-account',
      })
    ).status,
    400,
    'no field names another account',
  );
  assert.equal(
    (await owner.post('/api/v1/budgets', { source: 'subscription_model', monthlyUsd: 5 })).status,
    400,
  );
  assert.equal((await owner.get('/api/v1/usage?month=2026-13')).status, 400);
  assert.equal((await owner.get('/api/v1/usage?account=owner')).status, 400);
  assert.ok(
    !JSON.stringify(runtime.store.db.prepare('SELECT * FROM cost_events').all()).includes(SECRET),
    'no content in events',
  );
});

test('computer time used before the ledger is wired stays unbilled until it is, then bills once', async (t) => {
  const f = cloudFixture(t, { source: 'cloud_computer', microsPerSecond: E2B_MICROS_PER_SECOND });
  const lease = (await f.cloud.acquire({
    chatId: 'chat',
    requestId: 'one',
    owner: true,
  })) as Leased;
  const costs = f.cloud.costs;
  f.cloud.costs = null;
  f.advance(70_000);
  f.cloud.manager.account();
  assert.equal(allRows(f.store.db).length, 0);
  f.cloud.costs = costs;
  f.cloud.manager.account();
  assert.deepEqual(
    allRows(f.store.db).map((r) => JSON.parse(r.quantity).seconds),
    [70],
  );
  await f.cloud.release({ chatId: 'chat', jobId: lease.jobId, owner: true });
});
