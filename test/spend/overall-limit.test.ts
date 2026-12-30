import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createModels } from '@earendil-works/pi-ai/models';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { Costs } from '../../server/spend/costs.ts';
import { CostBudgets, OVERALL, OverallLimitError } from '../../server/spend/cost-budgets.ts';
import { OpenRouter, estimateMicros } from '../../server/models/openrouter.ts';
import { ProviderKeys } from '../../server/vault/provider-keys.ts';
import { Voice } from '../../server/voice/voice.ts';
import { usageReport } from '../../server/spend/usage-report.ts';
import { WebSearch } from '../../server/tools/web-search.ts';
import { readFileSync } from 'node:fs';
import { KEY_A, fakeOpenRouter } from '../support/openrouter-fixture.ts';
import { fake } from '../support/fake.ts';
import type { Context } from '@earendil-works/pi-ai';

type Refusal = Error & { code?: string; status?: number };

const MONTH = Date.UTC(2026, 10, 1);
const NOW = Date.UTC(2026, 10, 4, 12);
const OPUS = 'anthropic/claude-opus-5.5';
const context = fake<Context>({
  systemPrompt: 'Be brief.',
  messages: [{ role: 'user', content: 'x'.repeat(4000) }],
});
const paid = (account: string, source: string, amountMicros: number, at = NOW) => ({
  account,
  source,
  kind: source === 'speech' ? 'transcription' : 'conversation',
  resource: `${source}/x`,
  quantity: {},
  amountMicros,
  pricing: 'metered',
  at,
});

async function world() {
  const db = new DatabaseSync(':memory:');
  const now = () => NOW,
    periodStart = () => MONTH;
  const costs = new Costs(db, { now });
  const budgets = new CostBudgets(db, { now, costs, periodStart });
  const keys = new ProviderKeys(db, 'test-secret-that-is-long-enough-1234');
  const models = createModels();
  models.setProvider(openrouterProvider());
  const openrouter = new OpenRouter({
    db,
    keys,
    costs,
    budgets,
    periodStart,
    catalog: () => models.getModels('openrouter'),
    fetch: fakeOpenRouter().fetch,
    now,
  });
  const voice = new Voice({ db, keys, costs, budgets, periodStart, now });
  await openrouter.addKey('owner', KEY_A);
  await openrouter.catalog('owner');
  const model = models.getModel('openrouter', OPUS)!;
  const estimate = estimateMicros(
    { ...model, cost: openrouter.slot('owner')!.prices!.get(OPUS)! },
    context,
  );
  return {
    db,
    costs,
    budgets,
    openrouter,
    voice,
    model,
    estimate,
    begin: (account = 'owner') => openrouter.begin({ account, model, context }),
  };
}

test('the overall limit refuses every paid source once this month’s metered spend across sources uses it up', async () => {
  const w = await world();
  assert.ok(w.estimate > 10_000);
  w.budgets.setOverall('owner', 0.01);
  assert.throws(() => w.begin(), OverallLimitError);
  assert.equal(w.openrouter.reservations.size, 0, 'nothing is reserved for a refused call');
  w.costs.record(paid('owner', 'speech', 600_000));
  w.costs.record(paid('owner', 'openrouter', 300_000));
  w.costs.record({ ...paid('owner', 'cloud_computer', 50_000), kind: 'computer_time' });
  w.costs.record({
    ...paid('owner', 'subscription_model', 900_000),
    pricing: 'included_in_subscription',
  });
  w.budgets.setOverall('owner', 1);
  assert.deepEqual(w.budgets.overallSpend('owner'), { spentMicros: 950_000, reservedMicros: 0 });
  assert.throws(
    () => w.voice.reserve('owner', 60_000),
    (error: Refusal) =>
      error.code === 'cap_reached' &&
      error.status === 402 &&
      /overall monthly limit of \$1\.00 is used up/.test(error.message),
  );
  w.voice.reserve('owner', 50_000).release();
});

test('concurrent reservations cannot overshoot, within one source and across sources', async () => {
  const w = await world();
  w.budgets.setOverall('owner', (w.estimate * 1.5) / 1_000_000);
  const first = w.begin();
  assert.throws(() => w.begin(), OverallLimitError, 'the first call’s reservation fills the room');
  w.openrouter.release(first.reservation);
  const release = w.voice.reserve('owner', Math.ceil(w.estimate * 0.6));
  assert.equal(w.budgets.overallSpend('owner').reservedMicros, Math.ceil(w.estimate * 0.6));
  assert.throws(() => w.begin(), OverallLimitError);
  release.release();
  w.openrouter.release(w.begin().reservation);
  assert.equal(w.budgets.overallSpend('owner').reservedMicros, 0);
});

test('the month boundary: last month’s spend does not count', async () => {
  const w = await world();
  w.budgets.setOverall('owner', 1);
  w.costs.record(paid('owner', 'openrouter', 5_000_000, MONTH - 1));
  assert.equal(w.budgets.overallSpend('owner').spentMicros, 0);
  w.openrouter.release(w.begin().reservation);
  w.costs.record(paid('owner', 'openrouter', 999_999, MONTH));
  assert.equal(w.budgets.overallSpend('owner').spentMicros, 999_999);
  assert.throws(() => w.begin(), OverallLimitError);
});

test('another account’s spend, reservations and limit do not count', async () => {
  const w = await world();
  w.costs.record(paid('account:b', 'openrouter', 50_000_000));
  w.budgets.setOverall('account:b', 100);
  const releaseB = w.voice.reserve('account:b', 1_000_000);
  assert.deepEqual(w.budgets.overallSpend('account:b'), {
    spentMicros: 50_000_000,
    reservedMicros: 1_000_000,
  });
  assert.equal(w.budgets.overallCap('owner'), null);
  w.budgets.setOverall('owner', 5);
  assert.deepEqual(w.budgets.overallSpend('owner'), { spentMicros: 0, reservedMicros: 0 });
  w.openrouter.release(w.begin().reservation);
  releaseB.release();
});

test('an empty limit means unlimited; bad input is refused and the reserved key is no source', async () => {
  const w = await world();
  w.costs.record(paid('owner', 'openrouter', 90_000_000));
  assert.equal(w.budgets.overallReached('owner'), false);
  w.openrouter.release(w.begin().reservation);
  assert.equal(w.budgets.setOverall('owner', 20), 20_000_000);
  assert.equal(w.budgets.overallReached('owner'), true);
  assert.equal(w.budgets.setOverall('owner', null), null);
  assert.equal(w.budgets.overallCap('owner'), null);
  w.openrouter.release(w.begin().reservation);
  for (const bad of [0, NaN, '5'])
    assert.throws(() => w.budgets.setOverall('owner', bad), /overall monthly limit/);
  assert.throws(() => w.budgets.setCap('owner', OVERALL, 5), /Choose a metered source/);
});

test('the usage report carries the overall limit with this month’s metered spend and its state', async () => {
  const w = await world();
  w.costs.record(paid('owner', 'openrouter', 8_500_000));
  w.costs.record(paid('owner', 'openrouter', 9_000_000, MONTH - 1));
  const report = () =>
    usageReport({
      costs: w.costs,
      budgets: w.budgets,
      account: 'owner',
      owner: true,
      timezone: 'UTC',
      now: NOW,
    });
  assert.deepEqual(report().overall, { capMicros: null, spentMicros: 8_500_000, state: 'ok' });
  w.budgets.setOverall('owner', 8);
  assert.equal(report().overall.state, 'reached');
  assert.equal(
    usageReport({
      costs: w.costs,
      budgets: w.budgets,
      account: 'account:b',
      owner: false,
      timezone: 'UTC',
      now: NOW,
    }).overall.capMicros,
    null,
  );
});

test('the usage page counts what others spent on the owner’s keys, as the limit does', async () => {
  const w = await world();
  w.budgets.setOverall('owner', 1);
  w.costs.record(paid('owner', 'speech', 600_000));
  w.costs.record({ ...paid('account:b', 'speech', 390_000), meta: { via: 'owner' } });
  w.costs.record({ ...paid('account:b', 'speech', 5_000_000) });
  w.costs.record({ ...paid('account:b', 'speech', 5_000_000, MONTH - 1), meta: { via: 'owner' } });
  const report = (account: string) =>
    usageReport({
      costs: w.costs,
      budgets: w.budgets,
      account,
      owner: account === 'owner',
      timezone: 'UTC',
      now: NOW,
    });
  const mine = report('owner');
  assert.equal(mine.overall.spentMicros, w.budgets.overallSpend('owner').spentMicros);
  assert.equal(mine.overall.spentMicros, 990_000);
  assert.equal(mine.budgets.find((row) => row.source === 'speech')!.spentMicros, 990_000);
  assert.equal(mine.totals.moneyMicros, 600_000);
  assert.equal(report('account:b').overall.spentMicros, 5_390_000);
  assert.throws(() => w.budgets.assertOverall('owner', 20_000), OverallLimitError);
});

const TAVILY_KEY = 'tvly-dev-fixtureKey0123456789';
const RECORDED = readFileSync(new URL('../fixtures/tavily-search.json', import.meta.url), 'utf8');
async function withSearch() {
  const w = await world();
  const keys = new ProviderKeys(w.db, 'test-secret-that-is-long-enough-1234');
  const calls: string[] = [];
  const fetch = (async (url: string) => {
    calls.push(new URL(url).pathname);
    return new URL(url).pathname === '/usage'
      ? Response.json({ key: { usage: 0, limit: 1000 } })
      : new Response(RECORDED, { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  const search = new WebSearch({
    keys,
    costs: w.costs,
    budgets: w.budgets,
    periodStart: () => MONTH,
    now: () => NOW,
    fetch,
  });
  await search.addKey('owner', 'tavily', TAVILY_KEY);
  const searches = () => calls.filter((path) => path !== '/usage').length;
  return {
    ...w,
    search,
    searches,
    run: (query: string, runId = 'run-1') =>
      search.search(
        'owner',
        { query },
        { runId, rootRunId: `root-${runId}`, botId: 'bot', chatId: 'chat' },
      ),
  };
}

test('a web search is refused when other services’ spend has used the overall limit, and says where to raise it', async () => {
  const w = await withSearch();
  w.costs.record(paid('owner', 'speech', 600_000));
  w.costs.record(paid('owner', 'openrouter', 395_000));
  w.budgets.setOverall('owner', 1);
  const refused = await w.run('school term dates');
  assert.deepEqual(
    { status: refused.status, reason: refused.reason },
    { status: 'over_cap', reason: 'overall' },
  );
  assert.match(refused.message as string, /overall monthly limit of \$1\.00 is used up/);
  assert.equal(w.searches(), 0, 'nothing reached Tavily');
  assert.equal(w.search.reserved.size, 0, 'nothing is held for a refused search');
});
