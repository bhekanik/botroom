import { classifyModelFailure } from './model-fallback.ts';

import type { DatabaseSync } from 'node:sqlite';

import type { Timestamp } from '../spend/index.ts';

import type { Milliseconds, PiModel } from './model-ref.ts';

import type {
  Readiness,
  OpenedSubscription,
  AccountEntry,
  SubscriptionAccountsOptions,
  AccountEntryDraft,
  SubscriptionChoice,
  Serving,
  AccountSubscription,
  SignInStatusView,
  PromptAnswered,
  RefreshResult,
} from './subscription-types.ts';

import { Subscriptions } from './subscription-sign-in.ts';

import {
  OWN_SIGN_IN,
  REASONING_PROVIDERS,
  REASONING_PROVIDER_IDS,
} from './subscription-runtime.ts';

export type { SignInRuntime } from './subscription-types.ts';

export type { SubscriptionRuntime } from './subscription-types.ts';

export type { GuardedModels } from './subscription-types.ts';

export type { SubscriptionChoice } from './subscription-types.ts';

export type { SignInStatus } from './subscription-types.ts';

export type { SignInEvent } from './subscription-types.ts';

export type { SignInStatusView } from './subscription-types.ts';

export type { OpenedSubscription } from './subscription-types.ts';

export type { RefreshResult } from './subscription-types.ts';

export type { AccountSubscription } from './subscription-types.ts';

export type { SubscriptionAccountsOptions } from './subscription-types.ts';

export { REASONING_PROVIDER_IDS, REASONING_PROVIDERS } from './subscription-runtime.ts';

export { createSubscriptionRuntime } from './subscription-runtime.ts';

export { subscriptionModels } from './subscription-runtime.ts';

export { subscriptionChoices } from './subscription-runtime.ts';

export { SIGN_IN_FLOW_EDGES } from './subscription-sign-in.ts';

export { Subscriptions } from './subscription-sign-in.ts';

export { OWN_SIGN_IN } from './subscription-runtime.ts';

export { subscriptionAuthPath } from './subscription-runtime.ts';

const AUTH_FAILURE_VERDICTS = Object.freeze({
  apply: 'expire',
  unknown_account: 'ignore',
  stale_generation: 'ignore',
  signing_out: 'ignore',
  already_expired: 'ignore',
});

export function authFailureVerdict(
  entry: Readiness | undefined,
  provider: string,
  generation: number,
): keyof typeof AUTH_FAILURE_VERDICTS {
  if (!entry) return 'unknown_account';
  if (entry.generation !== generation) return 'stale_generation';
  if (entry.signingOut) return 'signing_out';
  return entry.expired.has(provider) ? 'already_expired' : 'apply';
}

export const refreshIsCurrent = (entry: Readiness, generation: number) =>
  generation === entry.generation && !entry.signingOut;

export class SubscriptionAccounts {
  declare db: DatabaseSync;
  declare open: (account: string) => OpenedSubscription | Promise<OpenedSubscription>;
  declare owner: string;
  declare shared: OpenedSubscription | null;
  declare household: () => boolean;
  declare timeoutMs: Milliseconds | undefined;
  declare ttlMs: Milliseconds;
  declare retryMs: Milliseconds;
  declare onChange: () => void;
  declare onStatus: (account: string) => void;
  declare onSignedIn: (account: string, provider: string) => void;
  declare report: (message: string) => void;
  declare now: () => Timestamp;
  declare telling: Set<string>;
  declare entries: Map<string, AccountEntry>;
  declare loading: Map<string, Promise<AccountEntry>>;
  declare sharedEntry?: AccountEntry;
  declare liveModels: Map<string, PiModel>;
  declare liveFetched: Map<string, Timestamp>;
  declare liveRetryAt: Map<string, Timestamp>;
  declare liveInflight: Map<string, Promise<RefreshResult>>;

  constructor({
    db,
    open,
    owner,
    shared = null,
    household = () => false,
    timeoutMs,
    ttlMs = 3600_000,
    retryMs = 60_000,
    onChange = () => {},
    onStatus = () => {},
    onSignedIn = () => {},
    report = () => {},
    now = Date.now,
  }: SubscriptionAccountsOptions) {
    Object.assign(this, {
      db,
      open,
      owner,
      shared,
      household,
      timeoutMs,
      ttlMs,
      retryMs,
      onChange,
      onStatus,
      onSignedIn,
      report,
      now,
    });
    this.telling = new Set();
    db.exec(`CREATE TABLE IF NOT EXISTS subscription_accounts (account TEXT PRIMARY KEY, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS subscription_expiry (account TEXT NOT NULL, provider TEXT NOT NULL, PRIMARY KEY(account,provider));
      CREATE TABLE IF NOT EXISTS subscription_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS subscription_live_models (provider TEXT NOT NULL, id TEXT NOT NULL, model TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(provider, id))`);
    this.entries = new Map();
    this.loading = new Map();
    this.liveModels = new Map();
    this.liveFetched = new Map();
    this.liveRetryAt = new Map();
    this.liveInflight = new Map();
    for (const row of db
      .prepare('SELECT provider, id, model FROM subscription_live_models')
      .all() as { provider: string; id: string; model: string }[]) {
      try {
        this.liveModels.set(`${row.provider}\u0000${row.id}`, JSON.parse(row.model) as PiModel);
      } catch {}
    }
  }
  async init(): Promise<this> {
    if (this.shared) {
      this.sharedEntry = await this.make(this.owner, this.shared);
      return this;
    }
    const accounts = [
      this.owner,
      ...(
        this.db.prepare('SELECT account FROM subscription_accounts ORDER BY created').all() as {
          account: string;
        }[]
      )
        .map((row) => row.account)
        .filter((a) => a !== this.owner),
    ];
    for (const account of accounts) await this.load(account);
    return this;
  }
  async make(account: string, opened: OpenedSubscription): Promise<AccountEntry> {
    const entry: AccountEntryDraft = {
      account,
      ...opened,
      list: [],
      generation: 0,
      signingOut: false,
      expired: new Set(
        (
          this.db
            .prepare('SELECT provider FROM subscription_expiry WHERE account=?')
            .all(account) as { provider: string }[]
        ).map((row) => row.provider),
      ),
    };
    entry.login = new Subscriptions(
      entry.models,
      this.db,
      () => this.refresh(account, 'signed_in'),
      {
        ...(this.timeoutMs === undefined ? {} : { timeoutMs: this.timeoutMs }),
        changed: () => this.tell(account),
      },
    );
    entry.catalog = await entry.choices();
    entry.list = entry.catalog.filter((model) => !entry.expired.has(model.provider));
    this.liveFetched.set(account, this.now());
    return entry as AccountEntry;
  }
  load(account: unknown): Promise<AccountEntry> {
    if (typeof account !== 'string' || !account)
      throw new Error('Botroom couldn’t tell which account this sign-in is for.');
    const existing = this.entries.get(account) ?? (this.shared ? this.sharedEntry : undefined);
    if (existing) return Promise.resolve(existing);
    if (!this.loading.has(account)) {
      const loading = Promise.resolve(this.open(account))
        .then((opened) => this.make(account, opened))
        .then((entry) => {
          this.entries.set(account, entry);
          this.onChange();
          return entry;
        })
        .finally(() => this.loading.delete(account));
      this.loading.set(account, loading);
    }
    return this.loading.get(account)!;
  }
  entry(account: string): AccountEntry | undefined {
    return this.entries.get(account) ?? (this.shared ? this.sharedEntry : undefined);
  }
  tell(account: string): void {
    if (this.telling.has(account)) return;
    this.telling.add(account);
    queueMicrotask(() => {
      this.telling.delete(account);
      this.onStatus(account);
    });
  }
  ownChoicesOf(account: string): SubscriptionChoice[] {
    return this.entry(account)?.list ?? [];
  }
  serving(account: string, provider: string): Serving | null {
    const own = this.entry(account);
    if (own?.list.some((m) => m.provider === provider))
      return { entry: own, holder: account, via: 'self' };
    const owner = account === this.owner ? undefined : this.entry(this.owner);
    if (
      owner &&
      owner !== own &&
      this.household() &&
      owner.list.some((m) => m.provider === provider)
    )
      return { entry: owner, holder: this.owner, via: 'household-owner' };
    return null;
  }
  choicesOf(account: string): SubscriptionChoice[] {
    const own = this.ownChoicesOf(account);
    if (account === this.owner || !this.household()) return own;
    const mine = new Set(own.map((m) => m.provider));
    const owner = this.entry(this.owner);
    return owner === this.entry(account)
      ? own
      : [...own, ...(owner?.list ?? []).filter((m) => !mine.has(m.provider))];
  }
  connected(account: string): boolean {
    return this.ownChoicesOf(account).length > 0;
  }
  usingOwner(account: string): boolean {
    return (
      account !== this.owner &&
      this.ownChoicesOf(account).length === 0 &&
      this.choicesOf(account).length > 0
    );
  }
  catalog(): SubscriptionChoice[] {
    if (this.sharedEntry) return this.sharedEntry.list;
    const seen = new Set<string>(),
      all: SubscriptionChoice[] = [];
    for (const entry of this.entries.values()) {
      for (const m of entry.catalog) {
        const key = `${m.provider}\u0000${m.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          all.push(m);
        }
      }
    }
    return all;
  }
  modelsFor(account: unknown): AccountSubscription | null {
    if (typeof account !== 'string' || !this.choicesOf(account).length) return null;
    const serve = (model: PiModel) => {
      const serving = this.serving(account, model.provider);
      if (
        !serving ||
        serving.entry.signingOut ||
        !serving.entry.list.some((own) => own.provider === model.provider && own.id === model.id)
      )
        throw new Error(OWN_SIGN_IN);
      return serving;
    };
    return {
      via: (model) => serve(model).via,
      streamSimple: (model, context, options) => {
        const { entry, holder } = serve(model);
        const generation = entry.generation;
        const stream = entry.guarded.streamSimple(model, context, options);
        void stream
          .result()
          .then(
            (message) => {
              if (
                REASONING_PROVIDERS.has(model.provider) &&
                classifyModelFailure(message).kind === 'authentication'
              )
                this.expire(holder, model.provider, generation);
            },
            () => {},
          )
          .catch(() => this.report('ChatGPT expiry could not be saved. Sign in again.'));
        return stream;
      },
    };
  }
  expire(account: string, provider: string, generation: number): void {
    const entry = this.entry(account);
    if (AUTH_FAILURE_VERDICTS[authFailureVerdict(entry, provider, generation)] !== 'expire') return;
    entry!.expired.add(provider);
    entry!.list = entry!.list.filter((model) => model.provider !== provider);
    try {
      this.db
        .prepare('INSERT OR IGNORE INTO subscription_expiry (account,provider) VALUES (?,?)')
        .run(account, provider);
    } finally {
      this.onChange();
      this.tell(account);
    }
  }
  status(account: string) {
    const entry = this.entry(account);
    return {
      ...(entry ? entry.login.status() : { provider: 'openai', method: 'chatgpt', flow: null }),
      connected: this.connected(account),
      expired: (entry?.expired.size ?? 0) > 0,
      usingHouseholdSignIn: this.usingOwner(account),
      ...(account === this.owner ? { householdCanUse: this.household() } : {}),
    };
  }
  async start(account: string): Promise<SignInStatusView> {
    const entry = await this.load(account);
    if (entry.signingOut)
      throw new Error('ChatGPT is signing out. Try signing in again in a moment.');
    for (const other of this.entries.values()) {
      if (other.account !== account && other.login.flow && !other.login.flow.settled)
        throw new Error(
          'Someone else is signing in to ChatGPT right now. Try again in a few minutes.',
        );
    }
    if (entry !== this.sharedEntry)
      this.db
        .prepare('INSERT OR IGNORE INTO subscription_accounts (account,created) VALUES (?,?)')
        .run(account, this.now());
    return entry.login.start();
  }
  respond(account: string, input: { id: string; promptId: string; value: string }): PromptAnswered {
    return this.require(account).login.respond(input);
  }
  cancel(account: string, id: string): SignInStatusView {
    return this.require(account).login.cancel(id);
  }
  require(account: string): AccountEntry {
    const entry = this.entry(account);
    if (!entry) throw new Error('Sign-in attempt not found.');
    return entry;
  }
  rememberLiveModels(models: readonly PiModel[]): void {
    if (!models.length) return;
    const now = this.now();
    const upsert = this.db.prepare(
      'INSERT INTO subscription_live_models VALUES (?,?,?,?) ON CONFLICT(provider, id) DO UPDATE SET model=excluded.model, updated=excluded.updated',
    );
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const model of models) {
        upsert.run(model.provider, model.id, JSON.stringify(model), now);
        this.liveModels.set(`${model.provider}\u0000${model.id}`, model);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  cachedLiveModels(provider?: string): PiModel[] {
    const all = [...this.liveModels.values()];
    return provider ? all.filter((model) => model.provider === provider) : all;
  }
  resolverModel(provider: string, id: string | null | undefined): PiModel | undefined {
    if (!id) return undefined;
    return this.liveModels.get(`${provider}\u0000${id}`);
  }
  async refreshIfStale(account: string): Promise<void> {
    const target = this.usingOwner(account) ? this.owner : account;
    const entry = this.entry(target);
    if (!entry || entry.signingOut || !entry.list.length) return;
    const now = this.now();
    const fetched = this.liveFetched.get(target) ?? 0;
    if (now - fetched < this.ttlMs) return;
    const retryAt = this.liveRetryAt.get(target) ?? 0;
    if (now < retryAt) return;
    let inflight = this.liveInflight.get(target);
    if (!inflight) {
      inflight = this.refresh(target)
        .catch((error) => {
          this.liveRetryAt.set(target, this.now() + this.retryMs);
          throw error;
        })
        .finally(() => {
          this.liveInflight.delete(target);
        });
      this.liveInflight.set(target, inflight);
    }
    try {
      await inflight;
    } catch {}
  }
  async refresh(
    account: string,
    audited: 'signed_in' | 'signed_out' | null = null,
  ): Promise<RefreshResult> {
    const entry = await this.load(account);
    if (entry.signingOut) return { connected: false, models: [] };
    const generation = audited === 'signed_in' ? ++entry.generation : entry.generation;
    if (audited === 'signed_in') {
      this.db
        .prepare('DELETE FROM subscription_expiry WHERE account=? AND provider=?')
        .run(account, 'openai');
      entry.expired.delete('openai');
      for (const provider of REASONING_PROVIDER_IDS) this.onSignedIn(account, provider);
    }
    if (audited) this.audit(account, audited);
    if (typeof entry.models.refresh === 'function')
      await entry.models.refresh({ allowNetwork: false, providers: REASONING_PROVIDER_IDS });
    const list = await entry.choices();
    if (!refreshIsCurrent(entry, generation))
      return { connected: this.connected(account), models: this.choicesOf(account) };
    entry.catalog = list;
    entry.list = list.filter((model) => !entry.expired.has(model.provider));
    this.liveFetched.set(account, this.now());
    this.liveRetryAt.delete(account);
    this.onChange();
    this.tell(account);
    return { connected: entry.list.length > 0, models: entry.list };
  }
  async signOut(account: string): Promise<RefreshResult> {
    const entry = this.entry(account);
    if (entry?.signOutPromise) return entry.signOutPromise;
    if (!entry || (entry === this.sharedEntry && account !== this.owner))
      return { connected: false, models: [] };
    if (entry.login.flow && !entry.login.flow.settled) entry.login.cancel(entry.login.flow.id);
    entry.generation++;
    entry.signingOut = true;
    entry.list = [];
    this.onChange();
    this.tell(account);
    entry.signOutPromise = (async () => {
      try {
        for (const provider of REASONING_PROVIDER_IDS) await entry.models.logout(provider);
        this.db.prepare('DELETE FROM subscription_expiry WHERE account=?').run(account);
        entry.expired.clear();
        this.audit(account, 'signed_out');
      } finally {
        entry.signingOut = false;
      }
      return this.refresh(account);
    })();
    try {
      return await entry.signOutPromise;
    } finally {
      entry.signOutPromise = null;
    }
  }
  audit(account: string, action: string): void {
    this.db
      .prepare('INSERT INTO subscription_audit(account,action,at) VALUES (?,?,?)')
      .run(account, action, this.now());
  }
  history(account: string): { action: string; at: Timestamp }[] {
    return this.db
      .prepare('SELECT action, at FROM subscription_audit WHERE account=? ORDER BY id')
      .all(account) as { action: string; at: Timestamp }[];
  }
  async close(): Promise<void> {
    for (const entry of new Set([
      ...(this.sharedEntry ? [this.sharedEntry] : []),
      ...this.entries.values(),
    ]))
      await entry.login.close();
  }
}
