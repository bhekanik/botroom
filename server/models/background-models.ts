import type { DatabaseSync } from 'node:sqlite';
import type {
  PreferenceAuditRow,
  PreferenceChange,
  PreferenceChangeOptions,
  Store,
} from '../store/index.ts';
import type { ModelChoiceRef, ModelRef } from './model-ref.ts';

export const BACKGROUND_JOBS = Object.freeze({
  dream: 'Dreaming',
  understanding: 'Preparing requests',
});

export type BackgroundJob = keyof typeof BACKGROUND_JOBS;
type JobModelInput = { provider?: unknown; model?: unknown } | null;
type JobModelChange =
  | (ModelRef & { inherited?: never })
  | { inherited: true; provider?: never; model?: never }
  | null;
type JobModelRow = { provider: string | null; model: string | null };
type RevisionRow = { revision: number | null };
export type BackgroundModelsOptions = {
  usable: (account: string) => ModelChoiceRef[];
  workspaceDream: () => ModelRef | null | undefined;
};

const settingKey = (account: string, job: string) => `background_models:${job}:${account}`;
const isAccount = (account: unknown): account is string =>
  typeof account === 'string' && account.length > 0 && account.length <= 200;

export class BackgroundModels {
  declare store: Store;
  declare db: DatabaseSync;
  declare usable: BackgroundModelsOptions['usable'];
  declare workspaceDream: BackgroundModelsOptions['workspaceDream'];

  constructor(store: Store, { usable, workspaceDream }: BackgroundModelsOptions) {
    this.store = store;
    this.db = store.db;
    this.usable = usable;
    this.workspaceDream = workspaceDream;
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS account_job_models (account TEXT NOT NULL, job TEXT NOT NULL, provider TEXT, model TEXT, PRIMARY KEY(account, job))',
    );
  }

  own(account: string, job: string): ModelRef | null | undefined {
    const row = this.db
      .prepare('SELECT provider, model FROM account_job_models WHERE account=? AND job=?')
      .get(account, job) as JobModelRow | undefined;
    if (!row) return undefined;
    return row.provider && row.model ? { provider: row.provider, model: row.model } : null;
  }

  effective(account: string, job: BackgroundJob): ModelRef | null {
    const own = this.own(account, job);
    if (own !== undefined || job === 'understanding') return own ?? null;
    return this.workspaceDream() ?? null;
  }

  revision(account: string, job: string): number {
    return (
      (
        this.db
          .prepare('SELECT MAX(id) AS revision FROM preference_audit WHERE setting=?')
          .get(settingKey(account, job)) as RevisionRow
      ).revision || 0
    );
  }

  validate(account: unknown, job: string, value: JobModelInput): ModelRef | null {
    if (!isAccount(account)) throw new Error('Sign in to choose your background models.');
    if (!Object.hasOwn(BACKGROUND_JOBS, job)) throw new Error('Unknown background job.');
    if (value === null) return null;
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !Object.hasOwn(value, 'provider') ||
      !Object.hasOwn(value, 'model') ||
      Object.keys(value).some((k) => !['provider', 'model'].includes(k)) ||
      typeof value.provider !== 'string' ||
      typeof value.model !== 'string'
    )
      throw new Error('Choose a model, or null for this job’s default.');
    if (!this.usable(account).some((m) => m.provider === value.provider && m.id === value.model))
      throw new Error(
        'Choose one of your own models: included, on your computer, or on your OpenRouter key.',
      );
    return { provider: value.provider, model: value.model };
  }

  set(
    account: string,
    job: string,
    value: JobModelInput,
    { expectedRevision, actor = 'human' }: PreferenceChangeOptions = {},
  ): PreferenceChange<JobModelChange> {
    const next = this.validate(account, job, value);
    if (!Number.isSafeInteger(expectedRevision))
      throw new Error('Reopen Settings to load the latest version, then choose again.');
    return this.change(account, job, next, { expectedRevision, actor });
  }

  change(
    account: string,
    job: string,
    value: JobModelChange,
    options: PreferenceChangeOptions,
  ): PreferenceChange<JobModelChange> {
    const read = (): JobModelChange => {
      const own = this.own(account, job);
      return own === undefined ? { inherited: true } : own;
    };
    const write = (v: JobModelChange) => {
      if (v?.inherited)
        this.db
          .prepare('DELETE FROM account_job_models WHERE account=? AND job=?')
          .run(account, job);
      else
        this.db
          .prepare(
            'INSERT INTO account_job_models VALUES (?,?,?,?) ON CONFLICT(account, job) DO UPDATE SET provider=excluded.provider, model=excluded.model',
          )
          .run(account, job, v?.provider ?? null, v?.model ?? null);
    };
    return this.store.changePreference(settingKey(account, job), value, read, write, options);
  }

  undo(
    account: unknown,
    { job, id, expectedRevision }: { job: string; id: number; expectedRevision: number },
  ): PreferenceChange<JobModelChange> {
    if (!isAccount(account) || !Object.hasOwn(BACKGROUND_JOBS, job))
      throw new Error('Unknown background job.');
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(expectedRevision))
      throw new Error('Choose a current background model change to undo.');
    const row = this.db
      .prepare('SELECT * FROM preference_audit WHERE id=? AND setting=?')
      .get(id, settingKey(account, job)) as PreferenceAuditRow | undefined;
    if (!row) throw new Error('Background model change not found.');
    if (this.revision(account, job) !== expectedRevision || expectedRevision !== id)
      throw new Error('A newer edit exists; undo cannot overwrite it.');
    return this.change(account, job, JSON.parse(row.beforeValue) as JobModelChange, {
      expectedRevision,
      actor: 'undo',
    });
  }
}
