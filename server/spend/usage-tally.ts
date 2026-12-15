import { tokensOf } from './costs.ts';
import type { CostEvent, CostMeta, CostQuantity, CostRow, Costs } from './costs.ts';
import type { Micros, Seconds, Timestamp, TokenCount } from './units.ts';
import type { MonthDay, MonthRange } from './usage-calendar.ts';
import { UsageWindows } from './usage-windows.ts';
import { WINDOW_ROW_FIELDS } from './usage-windows.ts';
import type { WindowRow } from './usage-windows.ts';

export type UsageTotals = {
  moneyMicros: Micros;
  tokens: TokenCount;
  computerSeconds: Seconds;
  events: number;
};
type Weights = Map<string, number>;
type BotUsage = {
  botId: string;
  amountMicros: Micros;
  tokens: TokenCount;
  seconds: Seconds;
  events: number;
  models: Weights;
};
export type JobUsage = {
  job: string;
  amountMicros: Micros;
  tokens: TokenCount;
  seconds: Seconds;
  events: number;
  unreported: number;
  routes: Weights;
};
type RunUsage = {
  runId: string | null;
  at: Timestamp;
  botId: string | null;
  chatId: string;
  kinds: Weights;
  models: Weights;
  amountMicros: Micros;
  tokens: TokenCount;
  metered: boolean;
};
type DayTally = {
  money: Record<string, Micros>;
  tokens: Record<string, TokenCount>;
  seconds: Record<string, Seconds>;
};

export const MONEY_SOURCES = ['openrouter', 'speech', 'web_search', 'cloud_computer', 'manual'];
export const TOKEN_SOURCES = [
  'subscription_model',
  'openrouter',
  'native_agent',
  'local_model',
  'custom_model',
];
export const TIME_SOURCES = ['cloud_computer', 'worker_computer'];
export const PLANS = [
  { id: 'chatgpt', label: 'ChatGPT' },
  { id: 'codex', label: 'Codex' },
  { id: 'claude', label: 'Claude Code' },
];
export const JOBS = [
  'conversation',
  'compaction',
  'naming',
  'dreaming',
  'attachment_reading',
  'coding_agents',
  'computer_time',
  'voice',
  'web_search',
  'fixed',
];
const JOB_OF: Record<string, string> = {
  conversation: 'conversation',
  compaction: 'compaction',
  acknowledgement: 'conversation',
  understanding: 'conversation',
  naming: 'naming',
  dreaming: 'dreaming',
  attachment_reading: 'attachment_reading',
  native_session: 'coding_agents',
  computer_time: 'computer_time',
  fixed: 'fixed',
  transcription: 'voice',
  speech_synthesis: 'voice',
  search: 'web_search',
  page_read: 'web_search',
};
const UTILITY_JOBS = new Set(['naming', 'dreaming']);
const FOLD_LIMIT = 2000;
const MONTHS_KEPT = 24;
const SAFE_ORDER = /^[\u0000-퟿]*$/;

function planOf(event: CostEvent): string | null {
  if (event.source === 'subscription_model') return 'chatgpt';
  if (event.source === 'native_agent')
    return event.meta?.engine === 'claude'
      ? 'claude'
      : event.meta?.engine === 'codex'
        ? 'codex'
        : null;
  return null;
}
const seconds = (event: { quantity?: CostQuantity }): Seconds => event.quantity?.seconds || 0;
const unreported = (event: CostEvent) => event.meta?.usageReported === false;
export const emptyTotals = (): UsageTotals => ({
  moneyMicros: 0,
  tokens: 0,
  computerSeconds: 0,
  events: 0,
});
const modelOf = (resource: string) =>
  typeof resource === 'string' && resource.includes('/')
    ? resource.slice(resource.indexOf('/') + 1)
    : resource;
const routeOf = (resource: string) =>
  typeof resource === 'string' && resource.includes('/')
    ? resource.slice(0, resource.indexOf('/'))
    : null;
export const top = (map: Weights) => [...map.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

function parsed(row: Omit<CostRow, 'account' | 'currency'>): CostEvent {
  return {
    ...row,
    quantity: JSON.parse(row.quantity) as CostQuantity,
    meta: JSON.parse(row.meta) as CostMeta,
  };
}

function finishedJob(entry: JobUsage) {
  const { routes, ...rest } = entry;
  return UTILITY_JOBS.has(entry.job)
    ? { ...rest, routes: [...routes.entries()].sort((a, b) => b[1] - a[1]).map(([route]) => route) }
    : rest;
}

class MonthTally {
  declare account: string;
  declare from: Timestamp;
  declare to: Timestamp;
  declare days: MonthDay[];
  last: { at: Timestamp; id: string } | null = null;
  totals = emptyTotals();
  plans = new Map(PLANS.map((plan) => [plan.id, { tokens: 0, unreported: 0 }]));
  daily: DayTally[];
  spent = new Map<string, Micros>();
  bots = new Map<string, BotUsage>();
  jobs = new Map<string, JobUsage>();
  runs = new Map<string, RunUsage>();
  dayIndex = 0;
  ats: Timestamp[] = [];
  amounts: Micros[] = [];
  sources: string[] = [];
  metered: boolean[] = [];
  sums = { money: [0], tokens: [0], seconds: [0] };
  planSums = new Map<string, number[]>(PLANS.map((plan) => [plan.id, [0]]));
  #view: ReturnType<MonthTally['finish']> | null = null;

  constructor(account: string, range: MonthRange) {
    this.account = account;
    this.from = range.from;
    this.to = range.to;
    this.days = range.days;
    this.daily = range.days.map(() => ({
      money: Object.fromEntries(MONEY_SOURCES.map((source) => [source, 0])),
      tokens: Object.fromEntries(TOKEN_SOURCES.map((source) => [source, 0])),
      seconds: Object.fromEntries(TIME_SOURCES.map((source) => [source, 0])),
    }));
  }

  follows(event: { at: Timestamp; id: string }): boolean {
    if (!this.last || event.at > this.last.at) return true;
    return (
      event.at === this.last.at &&
      SAFE_ORDER.test(event.id) &&
      SAFE_ORDER.test(this.last.id) &&
      event.id > this.last.id
    );
  }

  add(event: CostEvent): void {
    this.#view = null;
    this.last = { at: event.at, id: event.id };
    const amount = event.amountMicros || 0,
      tokens = tokensOf(event.quantity),
      time = seconds(event),
      plan = planOf(event);
    const index = this.ats.length;
    this.ats.push(event.at);
    this.amounts.push(amount);
    this.sources.push(event.source);
    this.metered.push(event.pricing === 'metered');
    this.sums.money.push(this.sums.money[index]! + amount);
    this.sums.tokens.push(this.sums.tokens[index]! + tokens);
    this.sums.seconds.push(this.sums.seconds[index]! + time);
    for (const [id, sums] of this.planSums)
      sums.push(sums[index]! + (id === plan ? tokensOf(event.quantity) : 0));

    this.totals.moneyMicros += amount;
    this.totals.tokens += tokens;
    this.totals.computerSeconds += time;
    this.totals.events += 1;
    this.spent.set(event.source, (this.spent.get(event.source) || 0) + amount);
    if (plan) {
      const entry = this.plans.get(plan)!;
      entry.tokens += tokensOf(event.quantity);
      if (unreported(event)) entry.unreported += 1;
    }
    while (this.dayIndex < this.days.length - 1 && event.at >= this.days[this.dayIndex]!.to)
      this.dayIndex += 1;
    const day = this.daily[this.dayIndex]!;
    if (event.source in day.money) day.money[event.source]! += amount;
    if (event.source in day.tokens) day.tokens[event.source]! += tokensOf(event.quantity);
    if (event.source in day.seconds) day.seconds[event.source]! += seconds(event);

    if (event.botId) {
      const bot = this.bots.get(event.botId) ?? {
        botId: event.botId,
        amountMicros: 0,
        tokens: 0,
        seconds: 0,
        events: 0,
        models: new Map(),
      };
      bot.amountMicros += amount;
      bot.tokens += tokensOf(event.quantity);
      bot.seconds += seconds(event);
      bot.events += 1;
      if (
        event.source !== 'cloud_computer' &&
        event.source !== 'worker_computer' &&
        event.source !== 'speech' &&
        event.source !== 'web_search'
      ) {
        const model = modelOf(event.resource),
          weight = amount * 1000 + tokensOf(event.quantity);
        bot.models.set(model, (bot.models.get(model) || 0) + weight);
      }
      this.bots.set(event.botId, bot);
    }
    const job = JOB_OF[event.kind] ?? 'conversation';
    const jobEntry = this.jobs.get(job) ?? {
      job,
      amountMicros: 0,
      tokens: 0,
      seconds: 0,
      events: 0,
      unreported: 0,
      routes: new Map(),
    };
    jobEntry.amountMicros += amount;
    jobEntry.tokens += tokensOf(event.quantity);
    jobEntry.seconds += seconds(event);
    jobEntry.events += 1;
    if (unreported(event)) jobEntry.unreported += 1;
    const route = routeOf(event.resource);
    if (UTILITY_JOBS.has(job) && route && event.meta?.outcome !== 'failed')
      jobEntry.routes.set(
        route,
        (jobEntry.routes.get(route) || 0) + amount * 1000 + tokensOf(event.quantity) + 1,
      );
    this.jobs.set(job, jobEntry);

    if (event.chatId) {
      const key = event.runId ?? `event:${event.id}`;
      const run = this.runs.get(key) ?? {
        runId: event.runId,
        at: event.at,
        botId: event.botId,
        chatId: event.chatId,
        kinds: new Map(),
        models: new Map(),
        amountMicros: 0,
        tokens: 0,
        metered: false,
      };
      const weight = amount * 1000 + tokensOf(event.quantity);
      run.at = Math.max(run.at, event.at);
      run.amountMicros += amount;
      run.tokens += tokensOf(event.quantity);
      run.metered ||= event.pricing === 'metered';
      run.kinds.set(job, (run.kinds.get(job) || 0) + weight + 1);
      if (
        event.kind !== 'computer_time' &&
        event.source !== 'speech' &&
        event.source !== 'web_search'
      )
        run.models.set(
          modelOf(event.resource),
          (run.models.get(modelOf(event.resource)) || 0) + weight + 1,
        );
      this.runs.set(key, run);
    }
  }

  #count(end: Timestamp): number {
    let lo = 0,
      hi = this.ats.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.ats[mid]! < end) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  before(end: Timestamp): { totals: UsageTotals; plans: Map<string, TokenCount> } {
    const count = this.#count(end);
    return {
      totals: {
        moneyMicros: this.sums.money[count]!,
        tokens: this.sums.tokens[count]!,
        computerSeconds: this.sums.seconds[count]!,
        events: count,
      },
      plans: new Map([...this.planSums].map(([id, sums]) => [id, sums[count]!])),
    };
  }

  spentUntil(end: Timestamp, keep: (source: string, metered: boolean) => boolean): Micros {
    let sum = 0;
    for (let index = 0, count = this.#count(end); index < count; index += 1)
      if (keep(this.sources[index]!, this.metered[index]!)) sum += this.amounts[index]!;
    return sum;
  }

  finish() {
    return {
      bots: [...this.bots.values()]
        .sort(
          (a, b) => b.amountMicros - a.amountMicros || b.tokens - a.tokens || b.seconds - a.seconds,
        )
        .map(({ models, ...bot }) => ({ ...bot, model: top(models) })),
      jobs: new Map([...this.jobs].map(([job, entry]) => [job, finishedJob(entry)])),
      topRuns: [...this.runs.values()]
        .filter((run) => run.amountMicros > 0 || run.tokens > 0)
        .sort((a, b) => b.amountMicros - a.amountMicros || b.tokens - a.tokens || b.at - a.at)
        .slice(0, 10)
        .map(({ kinds, models, ...run }) => ({ ...run, kind: top(kinds), model: top(models) })),
    };
  }

  view() {
    this.#view ??= this.finish();
    const view = this.#view;
    return {
      totals: { ...this.totals },
      plans: new Map([...this.plans].map(([id, entry]) => [id, { ...entry }])),
      daily: this.daily.map((day) => ({
        money: { ...day.money },
        tokens: { ...day.tokens },
        seconds: { ...day.seconds },
      })),
      spent: (source: string) => this.spent.get(source) || 0,
      bots: view.bots.map((bot) => ({ ...bot })),
      jobs: new Map(
        [...view.jobs].map(([job, entry]) => [
          job,
          'routes' in entry ? { ...entry, routes: [...entry.routes] } : { ...entry },
        ]),
      ),
      topRuns: view.topRuns.map((run) => ({ ...run })),
    };
  }
}
export type { MonthTally };

export class InTransaction extends Error {}

export class UsageTallies {
  declare costs: Costs;
  declare saved: boolean;
  seen: number | null = null;
  months = new Map<string, MonthTally>();
  declare windows: UsageWindows;

  constructor(costs: Costs, saved: boolean) {
    this.costs = costs;
    this.saved = saved;
    this.windows = new UsageWindows(
      costs,
      () => this.seen ?? 0,
      () => this.hold(),
    );
  }

  hold(): void {
    if (this.saved && this.costs.db.isTransaction)
      throw new InTransaction('Held usage tallies take no rows inside a transaction.');
  }

  #head(): number {
    return (
      (
        this.costs.db.prepare('SELECT MAX(rowid) AS rowid FROM cost_events').get() as {
          rowid: number | null;
        }
      ).rowid ?? 0
    );
  }

  #clear(): void {
    this.months.clear();
    this.windows.clear();
  }

  sync(): void {
    this.hold();
    const head = this.#head();
    const seen = this.seen;
    if (head === seen) return;
    if (seen === null || head < seen) {
      this.#clear();
      this.seen = head;
      return;
    }
    const delta = this.costs.db
      .prepare(
        `SELECT ${WINDOW_ROW_FIELDS} FROM cost_events WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT ?`,
      )
      .all(seen, head, FOLD_LIMIT + 1) as WindowRow[];
    if (delta.length > FOLD_LIMIT) {
      this.#clear();
      this.seen = head;
      return;
    }
    for (const deltaRow of delta) {
      const { rowid: _rowid, account, ownerKeyUse: _use, ...row } = deltaRow;
      let event: CostEvent | null = null;
      for (const [key, tally] of this.months) {
        if (tally.account !== account || row.at < tally.from || row.at >= tally.to) continue;
        if (!tally.follows(row)) {
          this.months.delete(key);
          continue;
        }
        event ??= parsed(row);
        tally.add(event);
      }
      this.windows.note(deltaRow);
    }
    this.seen = head;
  }

  month(account: string, zone: string, range: MonthRange): MonthTally {
    this.hold();
    const key = `${account}\u0000${zone}\u0000${range.month}`;
    let tally = this.months.get(key);
    if (tally) {
      this.months.delete(key);
      this.months.set(key, tally);
      return tally;
    }
    tally = new MonthTally(account, range);
    type EventRow = Omit<CostRow, 'account' | 'currency'>;
    const rows = this.costs.db
      .prepare(`SELECT id,at,botId,chatId,runId,source,kind,resource,quantity,amountMicros,pricing,meta FROM cost_events
      WHERE account=? AND at>=? AND at<? AND rowid<=? ORDER BY at, id`)
      .all(account, range.from, range.to, this.seen ?? 0) as EventRow[];
    for (const row of rows) tally.add(parsed(row));
    this.months.set(key, tally);
    while (this.months.size > MONTHS_KEPT) this.months.delete(this.months.keys().next().value!);
    return tally;
  }
}

const tallies = new WeakMap<Costs, UsageTallies>();
export function unsavedTallies(costs: Costs): UsageTallies {
  const fresh = new UsageTallies(costs, false);
  fresh.sync();
  return fresh;
}

export function usageTallies(costs: Costs): UsageTallies {
  if (costs.db.isTransaction) return unsavedTallies(costs);
  let held = tallies.get(costs);
  if (!held) {
    held = new UsageTallies(costs, true);
    tallies.set(costs, held);
  }
  held.sync();
  return held;
}
