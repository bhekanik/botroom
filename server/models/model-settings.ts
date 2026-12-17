import { curateModels } from './model-curation.ts';
import { assertOrchestratorModel, modelTier } from './model-strength.ts';
import { selectUtilityModel } from './utility-model.ts';
import type {
  PreferenceAuditRow,
  PreferenceChange,
  PreferenceChangeOptions,
  Store,
} from '../store/index.ts';
import type { Curation } from './model-curation.ts';
import type { Tier } from './openrouter-catalog.ts';
import type { ModelChoiceRef, ModelRef } from './model-ref.ts';

export const MODEL_JOBS = Object.freeze({
  new_bot: "New bots' conversation model",
  dream: 'Dreaming',
});
export type ModelJob = keyof typeof MODEL_JOBS;
export type RankingMode = 'measured' | 'curated';
export type PickerLists = { show: string[]; hide: string[] };
export type OfferedModel = ModelChoiceRef & { name?: string };
export type ModelSettingValue = ModelRef | PickerLists | RankingMode | null;
type ModelSettingInput =
  | { provider?: unknown; model?: unknown; show?: unknown; hide?: unknown }
  | string
  | null
  | undefined;
type ModelRefInput = { provider?: unknown; model?: unknown } | null | undefined;
type BaseModel = { provider: string; id: string };
export type JobSnapshot = ModelUse & { revision: number; elsewhere?: 'route' | 'list' | null };
type UsingOptions = { defaultModel?: BaseModel | null };
export type ModelUse = {
  source: 'setting' | 'default' | 'automatic';
  model: { provider: string; id: string; name: string } | null;
  unavailable: boolean;
  chosen: ModelRef | null;
};
type RevisionRow = { revision: number | null };

const key = (job: string) => `models:${job}`;
const ref = (value: ModelRefInput): ModelRef | null =>
  value && typeof value.provider === 'string' && typeof value.model === 'string'
    ? { provider: value.provider, model: value.model }
    : null;
const has = (choices: OfferedModel[], value: ModelRef | null) =>
  !!value && choices.some((c) => c.provider === value.provider && c.id === value.model);

export class ModelUnavailable extends Error {
  declare job: string;
  constructor(job: string) {
    super(
      `${(MODEL_JOBS as Readonly<Record<string, string>>)[job] ?? job}'s model isn't available, choose another in Settings → Models.`,
    );
    this.job = job;
  }
}

export class ModelSettings {
  declare store: Store;
  declare choices: () => OfferedModel[];
  constructor(store: Store, choices: () => OfferedModel[]) {
    this.store = store;
    this.choices = choices;
    store.db.exec(
      'CREATE TABLE IF NOT EXISTS model_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
    );
  }
  raw(name: string): ModelSettingInput {
    const row = this.store.db.prepare('SELECT value FROM model_settings WHERE key=?').get(name) as
      | { value: string }
      | undefined;
    return row ? JSON.parse(row.value) : null;
  }
  revision(job: string): number {
    return (
      (
        this.store.db
          .prepare('SELECT MAX(id) AS revision FROM preference_audit WHERE setting=?')
          .get(key(job)) as RevisionRow
      ).revision || 0
    );
  }

  picker(): PickerLists {
    const value = (this.raw('picker') || {}) as { show?: unknown; hide?: unknown };
    return {
      show: Array.isArray(value.show) ? value.show : [],
      hide: Array.isArray(value.hide) ? value.hide : [],
    };
  }
  curated(): (OfferedModel & Curation & { tier: Tier | null })[] {
    return curateModels(this.choices(), this.picker()).map((model) => ({
      ...model,
      tier: modelTier(model),
    }));
  }

  ranking(): RankingMode {
    return this.raw('ranking') === 'curated' ? 'curated' : 'measured';
  }

  job(job: 'picker'): PickerLists;
  job(job: 'ranking'): RankingMode;
  job(job: ModelJob): ModelRef | null;
  job(job: string): ModelSettingValue;
  job(job: string): ModelSettingValue {
    return job === 'picker'
      ? this.picker()
      : job === 'ranking'
        ? this.ranking()
        : ref(this.raw(job) as ModelRefInput);
  }

  validate(job: string, value: ModelSettingInput, actor?: string): ModelSettingValue {
    if (job === 'picker') {
      if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.keys(value).some((k) => !['show', 'hide'].includes(k))
      )
        throw new Error('Choose which models to show or hide.');
      const ids = new Set(this.choices().map((c) => c.id)),
        clean: Partial<PickerLists> = {};
      for (const name of ['show', 'hide'] as const) {
        const list = value[name] ?? [];
        if (
          !Array.isArray(list) ||
          list.length > 200 ||
          list.some((id) => typeof id !== 'string' || !ids.has(id))
        )
          throw new Error('Choose models that are currently offered.');
        clean[name] = [...new Set(list)].sort();
      }
      return clean as PickerLists;
    }
    if (job === 'ranking') {
      if (value !== 'measured' && value !== 'curated')
        throw new Error('Choose measured data or the curated families.');
      return value;
    }
    if (!Object.hasOwn(MODEL_JOBS, job)) throw new Error('Unknown model setting.');
    if (value === null) return null;
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).some((k) => !['provider', 'model'].includes(k))
    )
      throw new Error('Choose a model, or null to clear it.');
    const chosen = ref(value);
    const choices = this.choices();
    if (!has(choices, chosen)) throw new Error('Choose a currently offered subscription model.');
    if (job === 'new_bot' && chosen && actor !== 'undo') {
      const offered = choices.find((c) => c.provider === chosen.provider && c.id === chosen.model);
      const tier =
        offered && 'tier' in offered ? (offered as { tier?: Tier | null }).tier : undefined;
      assertOrchestratorModel({
        provider: chosen.provider,
        id: chosen.model,
        ...(tier !== undefined ? { tier } : {}),
        ...(offered && 'intelligence' in offered
          ? { intelligence: (offered as { intelligence?: number | null }).intelligence }
          : {}),
      });
    }
    return chosen;
  }

  set(
    job: string,
    value: ModelSettingInput,
    { expectedRevision, actor = 'human' }: PreferenceChangeOptions = {},
  ): PreferenceChange<ModelSettingValue> {
    const next = this.validate(job, value, actor);
    const write = (v: ModelSettingValue) => {
      if (
        v === null ||
        v === 'measured' ||
        (job === 'picker' && !(v as PickerLists).show.length && !(v as PickerLists).hide.length)
      )
        this.store.db.prepare('DELETE FROM model_settings WHERE key=?').run(job);
      else
        this.store.db
          .prepare(
            'INSERT INTO model_settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
          )
          .run(job, JSON.stringify(v));
    };
    return this.store.changePreference(key(job), next, () => this.job(job), write, {
      expectedRevision,
      actor,
    });
  }

  undo({
    job,
    id,
    expectedRevision,
  }: {
    job: string;
    id: number;
    expectedRevision: number;
  }): PreferenceChange<ModelSettingValue> {
    if (job !== 'picker' && job !== 'ranking' && !Object.hasOwn(MODEL_JOBS, job))
      throw new Error('Unknown model setting.');
    const row = this.store.db
      .prepare('SELECT * FROM preference_audit WHERE id=? AND setting=?')
      .get(id, key(job)) as PreferenceAuditRow | undefined;
    if (!row) throw new Error('Model setting change not found.');
    if (this.revision(job) !== expectedRevision || expectedRevision !== id)
      throw new Error('A newer edit exists; undo cannot overwrite it.');
    const before: ModelSettingInput = JSON.parse(row.beforeValue);
    return this.set(job, before, { expectedRevision, actor: 'undo' });
  }

  using(job: ModelJob, { defaultModel }: UsingOptions = {}): ModelUse {
    const choices = this.choices(),
      chosen = this.job(job);
    const find = (value: { provider: string | null; model: string | null | undefined }) => {
      const found = choices.find((c) => c.provider === value.provider && c.id === value.model);
      return found
        ? { provider: found.provider, id: found.id, name: found.name || found.id }
        : null;
    };
    if (chosen) {
      const model = find(chosen);
      return { source: 'setting', model, unavailable: !model, chosen };
    }
    const base = job === 'new_bot' ? defaultModel : selectUtilityModel(choices);
    const model = base ? find({ provider: base.provider, model: base.id ?? null }) : null;
    return {
      source: job === 'new_bot' ? 'default' : 'automatic',
      model,
      unavailable: false,
      chosen: null,
    };
  }

  snapshot({ defaultModel }: UsingOptions) {
    const jobs = {} as Record<ModelJob, JobSnapshot>;
    for (const job of Object.keys(MODEL_JOBS) as ModelJob[])
      jobs[job] = { ...this.using(job, { defaultModel }), revision: this.revision(job) };
    return {
      picker: { ...this.picker(), revision: this.revision('picker') },
      ranking: { value: this.ranking(), revision: this.revision('ranking') },
      jobs,
    };
  }
}
