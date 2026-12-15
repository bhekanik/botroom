import { PersonalSpendHolds, UNKNOWN_SPEND } from '../spend/index.ts';

import { monthStart } from '../spend/index.ts';

import { ModelRankings } from './model-rankings.ts';

import { overallLimitMessage, OverallLimitError } from '../spend/index.ts';

import { Credentials } from '../vault/index.ts';

import { HOUSEHOLD_OWNER, WORKSPACE_OWNER, UserRefusal } from '../access/index.ts';

import type { DatabaseSync } from 'node:sqlite';

import type { Context, ModelCost } from '@earendil-works/pi-ai';

import type { CostBudgets, Costs, Micros, Timestamp } from '../spend/index.ts';

import type { ProviderKeys } from '../vault/index.ts';

import type { Milliseconds, PiModel } from './model-ref.ts';

import type { OpenRouterEntry, OpenRouterList } from './openrouter-catalog.ts';

import type {
  ContextPart,
  Fetch,
  CatalogSlot,
  OpenRouterOptions,
  OpenRouterStatus,
  OpenRouterSpend,
  OpenRouterView,
  OpenRouterPicker,
  BegunRequest,
} from './openrouter-types.ts';

import { OPENROUTER } from './openrouter-identity.ts';

import {
  openRouterSlot,
  openRouterFetchModels,
  openRouterCatalog,
  openRouterRefreshRankings,
  openRouterView,
} from './openrouter-catalog-cache.ts';

export { OPENROUTER } from './openrouter-identity.ts';

export type { RankedChoice } from './openrouter-types.ts';

export type { OpenRouterView } from './openrouter-types.ts';

export type { PickerChoice } from './openrouter-types.ts';

export type { OpenRouterPicker } from './openrouter-types.ts';

export type { OpenRouterSpend } from './openrouter-types.ts';

export type { OpenRouterStatus } from './openrouter-types.ts';

export type { BegunRequest } from './openrouter-types.ts';

export type { OpenRouterOptions } from './openrouter-types.ts';

const API = 'https://openrouter.ai/api/v1';

export const NO_KEY =
  'This chat uses a pay-per-use OpenRouter model, and your account has no OpenRouter key. Add yours in Settings → Models, or choose a subscription model. Nothing was sent.';

export const CAP_REACHED =
  'Monthly OpenRouter limit reached. Raise it in Settings → Models, or wait for next month. Subscription models still work. Nothing was sent.';

export const HOUSEHOLD_CAP_REACHED =
  'The shared OpenRouter key has reached its owner’s monthly limit. Add your own key in Settings → Models, or wait for next month. Subscription models still work. Nothing was sent.';

const MAX_CAP_USD = 100_000;

export function estimateMicros(
  model: Pick<PiModel, 'maxTokens' | 'cost'>,
  context: Context | null | undefined,
): Micros {
  let chars = typeof context?.systemPrompt === 'string' ? context.systemPrompt.length : 0,
    images = 0;
  for (const message of context?.messages || []) {
    const parts: ContextPart[] =
      typeof message.content === 'string'
        ? [{ type: 'text', text: message.content }]
        : Array.isArray(message.content)
          ? message.content
          : [];
    for (const part of parts) {
      if (part?.type === 'image') images += 1;
      else if (typeof part?.text === 'string') chars += part.text.length;
      else if (typeof part?.thinking === 'string') chars += part.thinking.length;
      else if (part?.type === 'toolCall') chars += JSON.stringify(part.arguments ?? {}).length;
    }
  }
  const inputTokens = Math.ceil(chars / 4) + images * 1600;
  const outputTokens = Math.min(model.maxTokens > 0 ? model.maxTokens : 4096, 4096);
  const rate: Partial<ModelCost> = model.cost || {};
  return Math.ceil(inputTokens * (rate.input || 0) + outputTokens * (rate.output || 0));
}

function checkKey(key: unknown): string {
  if (typeof key !== 'string') throw new Error('Paste your OpenRouter API key.');
  const value = key.trim();
  if (!/^sk-or-[A-Za-z0-9_-]{16,256}$/.test(value))
    throw new Error('That doesn’t look like an OpenRouter API key. It starts with sk-or-.');
  return value;
}

export class OpenRouter {
  declare db: DatabaseSync;
  declare keys: ProviderKeys;
  declare credentials: Credentials;
  declare costs: Costs;
  declare piCatalog: () => readonly PiModel[];
  declare fetchImpl: Fetch;
  declare now: () => Timestamp;
  declare ttlMs: Milliseconds;
  declare retryMs: Milliseconds;
  declare timeoutMs: Milliseconds;
  declare budgets: CostBudgets | null;
  declare periodStart: () => Timestamp;
  declare cache: Map<string, CatalogSlot>;
  declare holds: PersonalSpendHolds;
  declare reservations: PersonalSpendHolds['items'];
  declare rankings: ModelRankings;

  constructor({
    db,
    keys,
    credentials = new Credentials({ db, keys }),
    costs,
    catalog,
    fetch: fetchImpl = (...args) => globalThis.fetch(...args),
    now = Date.now,
    ttlMs = 3600_000,
    retryMs = 60_000,
    timeoutMs = 10_000,
    periodStart,
    rankings,
    budgets = null,
  }: OpenRouterOptions) {
    Object.assign(this, {
      db,
      keys,
      credentials,
      costs,
      piCatalog: catalog,
      fetchImpl,
      now,
      ttlMs,
      retryMs,
      timeoutMs,
      budgets,
      periodStart: periodStart ?? (() => monthStart(this.now())),
    });
    this.cache = new Map();
    this.holds = new PersonalSpendHolds({ now });
    this.reservations = this.holds.items;
    this.rankings = rankings ?? new ModelRankings({ db, keys, fetch: fetchImpl, now, timeoutMs });
    budgets?.track(
      OPENROUTER,
      (account) => this.reservedMicros(account),
      (account) => this.holds.unknown(account),
    );
    db.exec(`CREATE TABLE IF NOT EXISTS openrouter_settings (account TEXT PRIMARY KEY, monthlyCapMicros INTEGER, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS openrouter_picker_choices (account TEXT NOT NULL, model TEXT NOT NULL, enabled INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(account, model));
      CREATE TABLE IF NOT EXISTS openrouter_models (id TEXT PRIMARY KEY, model TEXT NOT NULL, updated INTEGER NOT NULL);`);
  }

  async request(path: string, key?: string | null): Promise<Response> {
    const headers = {
      accept: 'application/json',
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    };
    return this.fetchImpl(`${API}${path}`, {
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  async addKey(account: string, key: unknown): Promise<OpenRouterStatus> {
    const value = checkKey(key);
    let response: Response;
    try {
      response = await this.request('/key', value);
    } catch {
      throw new Error('Couldn’t reach OpenRouter to check the key. Nothing was saved. Try again.');
    }
    if (response.status === 401 || response.status === 403)
      throw new Error(
        'OpenRouter didn’t accept that key. Check it at openrouter.ai/keys and try again.',
      );
    if (!response.ok)
      throw new Error('Couldn’t check the key with OpenRouter. Nothing was saved. Try again.');
    this.keys.set(account, OPENROUTER, value);
    this.cache.delete(account);
    return this.status(account);
  }
  removeKey(account: string): OpenRouterStatus {
    this.keys.remove(account, OPENROUTER);
    this.cache.delete(account);
    return this.status(account);
  }

  cap(account: string): Micros | null {
    return (
      (
        this.db
          .prepare('SELECT monthlyCapMicros FROM openrouter_settings WHERE account=?')
          .get(account) as { monthlyCapMicros: Micros | null } | undefined
      )?.monthlyCapMicros ?? null
    );
  }
  setCap(account: string, monthlyUsd: unknown): OpenRouterStatus {
    if (
      monthlyUsd !== null &&
      (typeof monthlyUsd !== 'number' ||
        !Number.isFinite(monthlyUsd) ||
        monthlyUsd <= 0 ||
        monthlyUsd > MAX_CAP_USD)
    ) {
      throw new Error(
        `Set a monthly limit between $0.01 and $${MAX_CAP_USD.toLocaleString('en-US')}, or none.`,
      );
    }
    const micros = monthlyUsd === null ? null : Math.round(monthlyUsd * 1_000_000);
    if (micros !== null && micros < 10_000)
      throw new Error('Set a monthly limit of at least $0.01, or none.');
    this.db
      .prepare(
        'INSERT INTO openrouter_settings VALUES (?,?,?) ON CONFLICT(account) DO UPDATE SET monthlyCapMicros=excluded.monthlyCapMicros, updated=excluded.updated',
      )
      .run(account, micros, this.now());
    return this.status(account);
  }
  spend(account: string): OpenRouterSpend {
    const from = this.periodStart();
    const household =
      account === this.credentials.owner
        ? this.costs.viaOwnerTotal({ from, source: OPENROUTER })
        : 0;
    const spent =
      this.costs.summary({ account, from, source: OPENROUTER }).amountMicros + household;
    return {
      from,
      amountMicros: spent,
      reservedMicros: this.reservedMicros(account),
      currency: 'USD',
    };
  }
  reservedMicros(account: string): Micros {
    let reserved = 0;
    for (const item of this.reservations.values())
      if (item.account === account || item.holder === account) reserved += item.amountMicros;
    return reserved;
  }
  status(account: string): OpenRouterStatus {
    const key = this.keys.status(account, OPENROUTER);
    const using = this.credentials.forAccount(account, OPENROUTER).owner === HOUSEHOLD_OWNER;
    const slot = this.slot(account);
    return {
      connected: key.connected,
      ...(key.connected ? { readable: key.readable, last4: key.last4, updated: key.updated } : {}),
      usingHouseholdKey: using,
      ...(account === WORKSPACE_OWNER
        ? { householdCanUse: this.credentials.shared(OPENROUTER) }
        : {}),
      unknownHolds: this.holds.unknown(account),
      storage: this.keys.available,
      monthlyCapMicros: this.cap(account),
      spend: this.spend(account),
      models: slot?.list
        ? { fetched: slot.fetched, error: slot.error ?? null }
        : { fetched: null, error: slot?.error ?? null },
    };
  }

  slot(account: string): CatalogSlot | null {
    return openRouterSlot(this, account);
  }
  fetchModels(key: string | null): Promise<OpenRouterEntry[]> {
    return openRouterFetchModels(this, key);
  }
  catalog(account: string, input1: { refresh?: boolean } = {}): Promise<OpenRouterList | null> {
    return openRouterCatalog(this, account, input1);
  }
  refreshRankings(account: string, list: OpenRouterList): void {
    return openRouterRefreshRankings(this, account, list);
  }
  view(account: string): OpenRouterView | null {
    return openRouterView(this, account);
  }
  overrides(account: string): Map<string, boolean> {
    return new Map(
      (
        this.db
          .prepare('SELECT model, enabled FROM openrouter_picker_choices WHERE account=?')
          .all(account) as { model: string; enabled: number }[]
      ).map((row): [string, boolean] => [row.model, row.enabled === 1]),
    );
  }
  pickerModels(account: string): OpenRouterPicker | null {
    const list = this.view(account);
    if (!list) return null;
    const overrides = this.overrides(account);
    return {
      ranking: list.ranking,
      curated: list.curated.map((model) => ({
        ...model,
        enabled: overrides.get(model.id) ?? true,
      })),
      others: list.others.map((model) => ({ ...model, enabled: overrides.get(model.id) ?? false })),
    };
  }
  choices(account: string) {
    const models = this.pickerModels(account);
    if (!models) return [];
    return [...models.curated, ...models.others]
      .filter((model) => model.enabled)
      .map(({ enabled: _enabled, hidden: _hidden, created: _created, ...model }) => model);
  }
  setModelEnabled(account: string, id: unknown, enabled: unknown): OpenRouterPicker | null {
    if (typeof id !== 'string' || !id || id.length > 200)
      throw new Error('Choose an OpenRouter model.');
    if (typeof enabled !== 'boolean') throw new Error('Say whether the model shows in pickers.');
    if (!this.knows(account, id))
      throw new Error('That model isn’t in your OpenRouter list. Refresh the list and try again.');
    this.db
      .prepare(
        'INSERT INTO openrouter_picker_choices VALUES (?,?,?,?) ON CONFLICT(account, model) DO UPDATE SET enabled=excluded.enabled, updated=excluded.updated',
      )
      .run(account, id, enabled ? 1 : 0, this.now());
    return this.pickerModels(account);
  }
  knows(account: string, id: unknown): boolean {
    const list = this.slot(account)?.list;
    return !!list && [...list.curated, ...list.others].some((model) => model.id === id);
  }

  rememberModels(models: ReadonlyMap<string, PiModel>): void {
    if (!models.size) return;
    const now = this.now();
    const upsert = this.db.prepare(
      'INSERT INTO openrouter_models VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET model=excluded.model, updated=excluded.updated',
    );
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const [id, model] of models) upsert.run(id, JSON.stringify(model), now);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  resolverModel(id: string | null | undefined, account?: string): PiModel | undefined {
    if (typeof id !== 'string' || !id) return undefined;
    if (account) {
      const fromAccount = this.slot(account)?.models?.get(id);
      if (fromAccount) return fromAccount;
    }
    for (const slot of this.cache.values()) {
      const found = slot.models?.get(id);
      if (found) return found;
    }
    const row = this.db.prepare('SELECT model FROM openrouter_models WHERE id=?').get(id) as
      | { model: string }
      | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(row.model) as PiModel;
    } catch {
      return undefined;
    }
  }

  canonicalSlug(account: string, id: string): string | null {
    return this.slot(account)?.slugs?.get(id) ?? null;
  }

  limitMessage(account: string, message: string): string {
    return this.holds.unknown(account).length || this.budgets?.unknownHolds(account).length
      ? `${message} ${UNKNOWN_SPEND}`
      : message;
  }

  async assertRunnable(account: string, id: string): Promise<void> {
    const held = this.credentials.forAccount(account, OPENROUTER).credential;
    if (!held) throw new Error(NO_KEY);
    held.get();
    await this.catalog(account);
    if (!this.knows(account, id))
      throw new Error(
        `OpenRouter doesn’t offer ${id} for your key right now. Choose another model. Nothing was sent.`,
      );
    if (this.capReached(account)) throw new UserRefusal(this.limitMessage(account, CAP_REACHED));
    if (this.budgets?.overallReached(account))
      throw new UserRefusal(
        this.limitMessage(account, overallLimitMessage(this.budgets.overallCap(account)!)),
      );
    if (this.householdCapReached(account))
      throw new UserRefusal(this.limitMessage(this.credentials.owner, HOUSEHOLD_CAP_REACHED));
  }
  householdCapReached(account: string): boolean {
    if (this.credentials.forAccount(account, OPENROUTER).owner !== HOUSEHOLD_OWNER) return false;
    const owner = this.credentials.owner;
    return this.capReached(owner) || this.budgets?.overallReached(owner) === true;
  }
  capReached(account: string): boolean {
    const cap = this.cap(account);
    if (cap === null) return false;
    const spend = this.spend(account);
    return spend.amountMicros + spend.reservedMicros >= cap;
  }
  begin({
    account,
    model,
    context,
  }: {
    account: string;
    model: PiModel;
    context: Context;
  }): BegunRequest {
    const { credential, owner: via } = this.credentials.forAccount(account, OPENROUTER);
    const apiKey = credential?.get();
    if (!apiKey) throw new Error(NO_KEY);
    const price = this.slot(account)?.prices?.get(model.id);
    const requestModel = price ? { ...model, cost: price } : model;
    const estimate = estimateMicros(requestModel, context);
    const fits = (holder: string) => {
      const cap = this.cap(holder);
      if (cap === null) return true;
      const spend = this.spend(holder);
      return spend.amountMicros + spend.reservedMicros + estimate <= cap;
    };
    if (!fits(account)) throw new Error(this.limitMessage(account, CAP_REACHED));
    this.budgets?.assertOverall(account, estimate);
    const holder = via === HOUSEHOLD_OWNER ? this.credentials.owner : account;
    if (holder !== account) {
      if (!fits(holder)) throw new Error(this.limitMessage(holder, HOUSEHOLD_CAP_REACHED));
      try {
        this.budgets?.assertOverall(holder, estimate);
      } catch (error) {
        if (error instanceof OverallLimitError)
          throw new Error(this.limitMessage(holder, HOUSEHOLD_CAP_REACHED));
        throw error;
      }
    }
    const hold = this.holds.reserve({
      account,
      holder,
      amountMicros: estimate,
      resource: `${model.provider}/${model.id}`,
    });
    return { apiKey, model: requestModel, reservation: hold.id, hold, via };
  }
  release(reservation: string): void {
    this.holds.release(reservation);
  }
}
