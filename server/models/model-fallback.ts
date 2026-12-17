import { isCustomProvider } from '../vault/index.ts';

import type { Timestamp } from '../spend/index.ts';

import { LATEST_RUN_IDS } from '../store/index.ts';
import type { PreferenceAuditRow, PreferenceChangeOptions, Store } from '../store/index.ts';

import type { Milliseconds, ModelRef } from './model-ref.ts';

export type { FailureVerdict } from './model-failure.ts';

export type { ModelCallEnd } from './model-failure.ts';

export type { FailureDescription } from './model-failure.ts';

export { FAILURE_CLASSES } from './model-failure.ts';

export { classifyModelFailure, isProviderExhausted } from './model-failure.ts';

export { providerName } from './model-failure.ts';

export { describeFailure } from './model-failure.ts';

export { annotateFailures } from './model-failure.ts';

export { describeFailureKind } from './model-failure.ts';

type RouteHold = { until: Timestamp; strikes: number };

export type RouteBackoff = RouteHold & { event: 'coalesced' | 'reset_named' | 'struck' };

type ModelRefInput = { provider?: unknown; model?: unknown } | null | undefined;

export type RunnableModel = { provider: string; id: string; name?: string };

export type ModelAttempt = ModelRef & { outcome: string; failure: string | null; at: Timestamp };

export type ModelAttemptInput = ModelRef & { outcome: string; failure?: string | null };

export type RunFailure = { kind: string; provider: string | null };

type RevisionRow = { revision: number | null };

type ResetUnits = Readonly<Record<string, Milliseconds>>;

export type FallbackModelView = ModelRef & { name: string; payPerUse: boolean; available: boolean };

export type FallbackSnapshot = {
  models: FallbackModelView[];
  revision: number;
  limit: number;
  maxAttempts: number;
  maxTries: number;
  sameModel: { enabled: boolean; revision: number };
};

export const FALLBACK_LIMIT = 4;

export const MAX_ATTEMPTS = 3;

export const MAX_TRIES = 6;

export const FALLBACK_SETTING = 'Settings → Models → “If a model fails”';

export const SAME_MODEL_SETTING =
  'Settings → Models → “Try the same model through my other providers first”';

export const ROUTE_LIMIT_BASE_MS = 60 * 60_000;

export const ROUTE_LIMIT_MAX_MS = 6 * 60 * 60_000;

export function routeBackoff(
  held: RouteHold | undefined,
  now: Timestamp,
  resetMs: Milliseconds | null = null,
): RouteBackoff {
  if (held && held.until > now && resetMs === null)
    return { event: 'coalesced', until: held.until, strikes: held.strikes };
  const strikes = (held?.strikes ?? 0) + 1;
  const wait =
    resetMs ?? Math.min(ROUTE_LIMIT_BASE_MS * 2 ** Math.min(strikes - 1, 8), ROUTE_LIMIT_MAX_MS);
  return { event: resetMs === null ? 'struck' : 'reset_named', until: now + wait, strikes };
}

const RESET_UNITS: ResetUnits = {
  s: 1_000,
  sec: 1_000,
  second: 1_000,
  m: 60_000,
  min: 60_000,
  minute: 60_000,
  h: 3_600_000,
  hr: 3_600_000,
  hour: 3_600_000,
};

export function resetAfterMs(text: unknown): Milliseconds | null {
  const found =
    typeof text === 'string'
      ? /try again in\s*~?\s*(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\b/i.exec(
          text,
        )
      : null;
  if (!found) return null;
  const unit =
    RESET_UNITS[found[2]!.toLowerCase().replace(/s$/, '')] ?? RESET_UNITS[found[2]!.toLowerCase()];
  const ms = Number(found[1]) * (unit ?? 0);
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, ROUTE_LIMIT_MAX_MS) : null;
}

const refKey = (ref: ModelRef) => `${ref.provider}\u0000${ref.model}`;

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

function cleanRef(value: ModelRefInput): ModelRef {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !['provider', 'model'].includes(key))
  )
    throw new Error('Each model needs only a provider and a model.');
  const { provider, model } = value;
  if (
    typeof provider !== 'string' ||
    !provider ||
    provider.length > 100 ||
    typeof model !== 'string' ||
    !model ||
    model.length > 200 ||
    FORBIDDEN.has(provider) ||
    FORBIDDEN.has(model)
  )
    throw new Error('Each model needs a provider and a model id.');
  return { provider, model };
}

export class ModelFallback {
  declare store: Store;
  declare usable: (account: string) => RunnableModel[];
  declare now: () => Timestamp;

  constructor(
    store: Store,
    {
      usable,
      now = Date.now,
    }: { usable: (account: string) => RunnableModel[]; now?: () => Timestamp },
  ) {
    Object.assign(this, { store, usable, now });
    store.db
      .exec(`CREATE TABLE IF NOT EXISTS model_fallback (account TEXT PRIMARY KEY, models TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS run_model_attempts (runId TEXT NOT NULL, seq INTEGER NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
        outcome TEXT NOT NULL, failure TEXT, at INTEGER NOT NULL, PRIMARY KEY(runId, seq));
      CREATE TABLE IF NOT EXISTS run_failures (runId TEXT PRIMARY KEY, kind TEXT NOT NULL, provider TEXT);
      CREATE TABLE IF NOT EXISTS model_routes (account TEXT PRIMARY KEY, sameModel INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS route_limits (account TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, until INTEGER NOT NULL, strikes INTEGER NOT NULL, PRIMARY KEY(account, provider, model));`);
  }

  limit(
    account: unknown,
    { provider, model }: { provider?: unknown; model?: unknown },
    { resetMs = null }: { resetMs?: Milliseconds | null } = {},
  ): Timestamp | null {
    if (
      typeof account !== 'string' ||
      !account ||
      typeof provider !== 'string' ||
      !provider ||
      typeof model !== 'string' ||
      !model
    )
      return null;
    const held = this.store.db
      .prepare('SELECT until, strikes FROM route_limits WHERE account=? AND provider=? AND model=?')
      .get(account, provider, model) as RouteHold | undefined;
    const { event, until, strikes } = routeBackoff(held, this.now(), resetMs);
    if (event === 'coalesced') return until;
    this.store.db
      .prepare(
        'INSERT INTO route_limits VALUES (?,?,?,?,?) ON CONFLICT(account, provider, model) DO UPDATE SET until=excluded.until, strikes=excluded.strikes',
      )
      .run(account, provider.slice(0, 100), model.slice(0, 200), until, strikes);
    return until;
  }
  limitedUntil(account: unknown, { provider, model }: ModelRef): Timestamp | null {
    if (typeof account !== 'string' || !account) return null;
    const until = (
      this.store.db
        .prepare('SELECT until FROM route_limits WHERE account=? AND provider=? AND model=?')
        .get(account, provider, model) as Pick<RouteHold, 'until'> | undefined
    )?.until;
    return Number.isSafeInteger(until) && until! > this.now() ? until! : null;
  }
  clearLimit(account: unknown, provider: string, model: string | null = null): void {
    if (typeof account !== 'string' || !account) return;
    if (model === null)
      this.store.db
        .prepare('DELETE FROM route_limits WHERE account=? AND provider=?')
        .run(account, provider);
    else
      this.store.db
        .prepare('DELETE FROM route_limits WHERE account=? AND provider=? AND model=?')
        .run(account, provider, model);
  }
  setting(account: string): string {
    return `model_fallback:${account}`;
  }
  revision(account: string): number {
    return (
      (
        this.store.db
          .prepare('SELECT MAX(id) AS revision FROM preference_audit WHERE setting=?')
          .get(this.setting(account)) as RevisionRow
      ).revision || 0
    );
  }

  chain(account: string): ModelRef[] {
    const row = this.store.db
      .prepare('SELECT models FROM model_fallback WHERE account=?')
      .get(account) as { models: string } | undefined;
    if (!row) return [];
    try {
      const list: unknown = JSON.parse(row.models);
      return Array.isArray(list)
        ? list.slice(0, FALLBACK_LIMIT).flatMap((item) => {
            try {
              return [cleanRef(item)];
            } catch {
              return [];
            }
          })
        : [];
    } catch {
      return [];
    }
  }

  validate(account: string, models: unknown): ModelRef[] {
    if (!Array.isArray(models)) throw new Error('Send the list of models to try, in order.');
    if (models.length > FALLBACK_LIMIT)
      throw new Error(`Choose at most ${FALLBACK_LIMIT} models to try.`);
    const usable = this.usable(account),
      seen = new Set();
    return models.map((item) => {
      const ref = cleanRef(item);
      if (seen.has(refKey(ref))) throw new Error('Each model can be in the list once.');
      seen.add(refKey(ref));
      if (!usable.some((m) => m.provider === ref.provider && m.id === ref.model)) {
        throw new Error(
          ref.provider === 'openrouter'
            ? 'Choose an OpenRouter model from your own list. Add your OpenRouter key above first.'
            : isCustomProvider(ref.provider)
              ? 'Choose a model one of your own providers offers. Add the provider above first.'
              : 'Choose a model your subscription currently offers.',
        );
      }
      return ref;
    });
  }

  set(
    account: unknown,
    models: unknown,
    { expectedRevision, actor = 'human' }: PreferenceChangeOptions = {},
  ): FallbackSnapshot & { auditId: number } {
    if (typeof account !== 'string' || !account)
      throw new Error('Sign in to change your fallback models.');
    if (
      expectedRevision !== undefined &&
      (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
    )
      throw new Error('Expected revision must be an integer.');
    const next = this.validate(account, models);
    const write = (value: ModelRef[]) => {
      if (!value.length)
        this.store.db.prepare('DELETE FROM model_fallback WHERE account=?').run(account);
      else
        this.store.db
          .prepare(
            'INSERT INTO model_fallback VALUES (?,?,?) ON CONFLICT(account) DO UPDATE SET models=excluded.models, updated=excluded.updated',
          )
          .run(account, JSON.stringify(value), this.now());
    };
    const result = this.store.changePreference(
      this.setting(account),
      next,
      () => this.chain(account),
      write,
      { expectedRevision, actor },
    );
    return { ...this.snapshot(account), auditId: result.auditId };
  }

  undo(
    account: string,
    { id, expectedRevision }: { id: number; expectedRevision: number },
  ): FallbackSnapshot & { auditId: number } {
    const row = this.store.db
      .prepare('SELECT * FROM preference_audit WHERE id=? AND setting=?')
      .get(id, this.setting(account)) as PreferenceAuditRow | undefined;
    if (!row) throw new Error('Fallback model change not found.');
    if (this.revision(account) !== expectedRevision || expectedRevision !== id)
      throw new Error('A newer change exists; undo skipped.');
    return this.set(account, JSON.parse(row.beforeValue), { expectedRevision, actor: 'undo' });
  }

  routesSetting(account: string): string {
    return `model_routes:${account}`;
  }
  routesRevision(account: string): number {
    return (
      (
        this.store.db
          .prepare('SELECT MAX(id) AS revision FROM preference_audit WHERE setting=?')
          .get(this.routesSetting(account)) as RevisionRow
      ).revision || 0
    );
  }
  sameModel(account: unknown): boolean {
    if (typeof account !== 'string' || !account) return false;
    const row = this.store.db
      .prepare('SELECT sameModel FROM model_routes WHERE account=?')
      .get(account) as { sameModel: number } | undefined;
    return row ? row.sameModel === 1 : true;
  }
  setSameModel(
    account: unknown,
    enabled: unknown,
    { expectedRevision, actor = 'human' }: PreferenceChangeOptions = {},
  ): FallbackSnapshot & { auditId: number } {
    if (typeof account !== 'string' || !account) throw new Error('Sign in to change this setting.');
    if (typeof enabled !== 'boolean')
      throw new Error('Say whether to try the same model through your other providers first.');
    if (
      expectedRevision !== undefined &&
      (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
    )
      throw new Error('Expected revision must be an integer.');
    const write = (value: boolean) =>
      this.store.db
        .prepare(
          'INSERT INTO model_routes VALUES (?,?,?) ON CONFLICT(account) DO UPDATE SET sameModel=excluded.sameModel, updated=excluded.updated',
        )
        .run(account, value ? 1 : 0, this.now());
    const result = this.store.changePreference(
      this.routesSetting(account),
      enabled,
      () => this.sameModel(account),
      write,
      { expectedRevision, actor },
    );
    return { ...this.snapshot(account), auditId: result.auditId };
  }

  snapshot(account: string): FallbackSnapshot {
    const usable = this.usable(account);
    const models = this.chain(account).map((ref) => {
      const found = usable.find((m) => m.provider === ref.provider && m.id === ref.model);
      return {
        ...ref,
        name: found?.name || ref.model,
        payPerUse: ref.provider === 'openrouter',
        available: !!found,
      };
    });
    return {
      models,
      revision: this.revision(account),
      limit: FALLBACK_LIMIT,
      maxAttempts: MAX_ATTEMPTS,
      maxTries: MAX_TRIES,
      sameModel: { enabled: this.sameModel(account), revision: this.routesRevision(account) },
    };
  }

  attemptsByLatestRun(): Map<string, ModelAttempt[]> {
    const rows = this.store.db
      .prepare(
        `SELECT runId, provider, model, outcome, failure, at FROM run_model_attempts WHERE runId IN (${LATEST_RUN_IDS}) ORDER BY runId, seq`,
      )
      .all() as (ModelAttempt & { runId: string })[];
    const byRun = new Map<string, ModelAttempt[]>();
    for (const { runId, ...attempt } of rows) {
      const list = byRun.get(runId);
      if (list) list.push(attempt);
      else byRun.set(runId, [attempt]);
    }
    return byRun;
  }
  attempts(runId: unknown): ModelAttempt[] {
    if (typeof runId !== 'string' || !runId) return [];
    return this.store.db
      .prepare(
        'SELECT provider, model, outcome, failure, at FROM run_model_attempts WHERE runId=? ORDER BY seq',
      )
      .all(runId) as ModelAttempt[];
  }
  recordFailure(
    runId: string,
    { kind, provider = null }: { kind: string; provider?: unknown },
  ): void {
    this.store.db
      .prepare('INSERT OR IGNORE INTO run_failures VALUES (?,?,?)')
      .run(runId, kind, typeof provider === 'string' ? provider.slice(0, 100) : null);
  }
  failure(runId: unknown): RunFailure | null {
    if (typeof runId !== 'string' || !runId) return null;
    return (
      (this.store.db.prepare('SELECT kind, provider FROM run_failures WHERE runId=?').get(runId) as
        | RunFailure
        | undefined) ?? null
    );
  }
  record(runId: string, { provider, model, outcome, failure = null }: ModelAttemptInput): number {
    const seq = (
      this.store.db
        .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM run_model_attempts WHERE runId=?')
        .get(runId) as { seq: number }
    ).seq;
    this.store.db
      .prepare('INSERT INTO run_model_attempts VALUES (?,?,?,?,?,?,?)')
      .run(runId, seq, provider, model, outcome, failure, this.now());
    return seq;
  }
}
