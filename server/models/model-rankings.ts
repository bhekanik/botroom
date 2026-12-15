import { WORKSPACE_OWNER } from '../access/index.ts';

import type { DatabaseSync } from 'node:sqlite';

import type { Timestamp } from '../spend/index.ts';

import type { ProviderKeys } from '../vault/index.ts';

import type { Milliseconds } from './model-ref.ts';

import type { RankingMode } from './model-settings.ts';

import { readAaModel, rankModels, readEndpoints } from './model-ranking-score.ts';

import type {
  ModelSpeed,
  AaModel,
  AaRow,
  RankableModel,
  ModelRanking,
} from './model-ranking-score.ts';

export { TIER_SIZE } from './model-ranking-score.ts';

export type { AaModel } from './model-ranking-score.ts';

export type { ModelSpeed } from './model-ranking-score.ts';

export type { RankableModel } from './model-ranking-score.ts';

export type { RankEvidence } from './model-ranking-score.ts';

export type { ModelRanking } from './model-ranking-score.ts';

export { readAaModel } from './model-ranking-score.ts';

export { matchModels } from './model-ranking-score.ts';

export { readEndpoints } from './model-ranking-score.ts';

export { rankModels } from './model-ranking-score.ts';

export const ARTIFICIAL_ANALYSIS = 'artificialanalysis';

export const AA_URL = 'https://artificialanalysis.ai/api/v2/language/models/free';

export const AA_KEYS_URL = 'https://artificialanalysis.ai/api-key-management-redirect';

const OPENROUTER_API = 'https://openrouter.ai/api/v1';

export const MODES = Object.freeze(['measured', 'curated']);

const DAY = 24 * 3600_000;

const MAX_AA_PAGES = 10;

const MAX_SPEED_LOOKUPS = 40;

const SPEED_CONCURRENCY = 4;

type Fetch = typeof globalThis.fetch;

type StoredSpeed = ModelSpeed & { fetched: Timestamp };

type Cached<Data> = { fetched: Timestamp | null; data: Data };

export type ModelRankingsOptions = {
  db: DatabaseSync;
  keys: ProviderKeys;
  fetch?: Fetch;
  now?: () => Timestamp;
  ttlMs?: Milliseconds;
  retryMs?: Milliseconds;
  timeoutMs?: Milliseconds;
  mode?: () => RankingMode;
};

export type RankingStatus = {
  mode: RankingMode;
  key: { connected: boolean; storage: boolean; readable?: boolean; last4?: string };
  fetched: Timestamp | null;
  models: number;
  error: string | null;
};

function checkKey(key: unknown): string {
  if (typeof key !== 'string') throw new Error('Paste your Artificial Analysis API key.');
  const value = key.trim();
  if (!/^[\x21-\x7e]{16,512}$/.test(value))
    throw new Error('That doesn’t look like an Artificial Analysis API key.');
  return value;
}

export class ModelRankings {
  declare db: DatabaseSync;
  declare keys: ProviderKeys;
  declare fetchImpl: Fetch;
  declare now: () => Timestamp;
  declare ttlMs: Milliseconds;
  declare retryMs: Milliseconds;
  declare timeoutMs: Milliseconds;
  declare mode: () => RankingMode;
  declare aa: Cached<AaModel[]>;
  declare speeds: Cached<Map<string, StoredSpeed>>;
  declare aaState: { retryAt: Timestamp; error: string | null; inflight: Promise<void> | null };
  declare speedState: { retryAt: Timestamp; inflight: Promise<void> | null };

  constructor({
    db,
    keys,
    fetch: fetchImpl = (...args) => globalThis.fetch(...args),
    now = Date.now,
    ttlMs = DAY,
    retryMs = 15 * 60_000,
    timeoutMs = 10_000,
    mode = () => 'measured',
  }: ModelRankingsOptions) {
    Object.assign(this, { db, keys, fetchImpl, now, ttlMs, retryMs, timeoutMs, mode });
    db.exec(
      'CREATE TABLE IF NOT EXISTS model_ranking_cache (source TEXT PRIMARY KEY, fetched INTEGER NOT NULL, value TEXT NOT NULL)',
    );
    this.aa = this.load('aa', (rows) =>
      Array.isArray(rows) ? (rows.map(readAaModel).filter(Boolean) as AaModel[]) : [],
    );
    this.speeds = this.load(
      'openrouter-speed',
      (value) =>
        new Map<string, StoredSpeed>(
          Object.entries(value && typeof value === 'object' ? value : {}).filter(
            ([, v]) => v && typeof v === 'object' && Number.isFinite(v.fetched),
          ),
        ),
    );
    this.aaState = { retryAt: 0, error: null, inflight: null };
    this.speedState = { retryAt: 0, inflight: null };
  }

  load<Data>(source: string, read: (value: unknown) => Data): Cached<Data> {
    const row = this.db
      .prepare('SELECT fetched, value FROM model_ranking_cache WHERE source=?')
      .get(source) as { fetched: Timestamp; value: string } | undefined;
    if (!row) return { fetched: null, data: read(null) };
    try {
      return { fetched: row.fetched, data: read(JSON.parse(row.value)) };
    } catch {
      return { fetched: null, data: read(null) };
    }
  }
  save(source: string, fetched: Timestamp, value: unknown): void {
    this.db
      .prepare(
        'INSERT INTO model_ranking_cache VALUES (?,?,?) ON CONFLICT(source) DO UPDATE SET fetched=excluded.fetched, value=excluded.value',
      )
      .run(source, fetched, JSON.stringify(value));
  }

  currentMode(): RankingMode {
    const value = this.mode();
    return MODES.includes(value) ? value : 'measured';
  }

  status(): RankingStatus {
    const stored = this.keys.status(WORKSPACE_OWNER, ARTIFICIAL_ANALYSIS);
    const key: RankingStatus['key'] = { connected: stored.connected, storage: this.keys.available };
    if (stored.connected) Object.assign(key, { readable: stored.readable, last4: stored.last4 });
    return {
      mode: this.currentMode(),
      key,
      fetched: this.aa.fetched,
      models: this.aa.data.length,
      error: this.aaState.error,
    };
  }

  async addKey(key: unknown): Promise<RankingStatus> {
    const value = checkKey(key);
    const rows = await this.fetchAa(value, { checking: true });
    this.keys.set(WORKSPACE_OWNER, ARTIFICIAL_ANALYSIS, value);
    this.storeAa(rows);
    return this.status();
  }
  removeKey(): RankingStatus {
    this.keys.remove(WORKSPACE_OWNER, ARTIFICIAL_ANALYSIS);
    this.db.prepare("DELETE FROM model_ranking_cache WHERE source='aa'").run();
    this.aa = { fetched: null, data: [] };
    Object.assign(this.aaState, { error: null, retryAt: 0 });
    return this.status();
  }

  async fetchAa(key: string, { checking = false }: { checking?: boolean } = {}): Promise<AaRow[]> {
    const rows: AaRow[] = [];
    for (let page = 1; page <= MAX_AA_PAGES; page += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(`${AA_URL}?page=${page}`, {
          headers: { accept: 'application/json', 'x-api-key': key },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch {
        throw new Error(
          checking
            ? 'Couldn’t reach Artificial Analysis to check the key. Nothing was saved. Try again.'
            : 'Couldn’t reach Artificial Analysis.',
        );
      }
      if (response.status === 401 || response.status === 403)
        throw new Error(
          'Artificial Analysis didn’t accept that key. Check it on artificialanalysis.ai and try again.',
        );
      if (response.status === 429)
        throw new Error('Artificial Analysis’s daily limit is used up. Botroom tries again later.');
      if (!response.ok)
        throw new Error('Artificial Analysis didn’t return its model list. Try again later.');
      let body: { data?: unknown; pagination?: { has_more?: unknown } | null } | null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (!body || typeof body !== 'object' || !Array.isArray(body.data))
        throw new Error('Artificial Analysis returned a list Botroom couldn’t read.');
      rows.push(...body.data.slice(0, 2000));
      if (body.pagination?.has_more !== true) break;
    }
    return rows;
  }
  storeAa(rows: AaRow[]): void {
    const data = rows.map(readAaModel).filter(Boolean) as AaModel[];
    const fetched = this.now();
    this.aa = { fetched, data };
    this.aaState.error = null;
    this.save(
      'aa',
      fetched,
      data.map((m) => ({
        slug: m.slug,
        name: m.name,
        model_creator: { slug: m.creator[0] ?? null, name: m.creator[1] ?? null },
        evaluations: { artificial_analysis_intelligence_index: m.intelligence },
        performance: {
          median_output_tokens_per_second: m.tokensPerSecond,
          median_time_to_first_token_seconds: m.firstTokenSeconds,
        },
      })),
    );
  }

  async refreshAa(): Promise<void> {
    const state = this.aaState;
    if (state.inflight) return state.inflight;
    let key;
    try {
      key = this.keys.get(WORKSPACE_OWNER, ARTIFICIAL_ANALYSIS);
    } catch (error) {
      state.error = (error as Error).message;
      return;
    }
    if (
      !key ||
      this.now() < state.retryAt ||
      (this.aa.fetched !== null && this.now() - this.aa.fetched < this.ttlMs)
    )
      return;
    state.inflight = this.fetchAa(key)
      .then(
        (rows) => this.storeAa(rows),
        (error) => {
          state.error = error.message;
          state.retryAt = this.now() + this.retryMs;
        },
      )
      .finally(() => {
        state.inflight = null;
      });
    return state.inflight;
  }

  async refreshSpeeds(
    openrouterKey: string | null | undefined,
    models: RankableModel[],
  ): Promise<void> {
    const state = this.speedState;
    if (state.inflight) return state.inflight;
    if (!openrouterKey || this.now() < state.retryAt) return;
    const ranked = rankModels(models, { aa: this.aa.data });
    if (!ranked) return;
    const stale = (id: string) => {
      const held = this.speeds.data.get(id);
      return !held || this.now() - held.fetched >= this.ttlMs;
    };
    const wanted = models
      .filter(
        (m) =>
          !m.hidden &&
          !ranked.strongest.includes(m.id) &&
          (ranked.evidence.get(m.id)?.intelligence ?? -Infinity) >= ranked.floor,
      )
      .map((m) => m.id)
      .filter((id) => /^[A-Za-z0-9._~-]{1,100}\/[A-Za-z0-9._:-]{1,100}$/.test(id) && stale(id))
      .slice(0, MAX_SPEED_LOOKUPS);
    if (!wanted.length) return;
    state.inflight = (async () => {
      let failures = 0;
      const queue = [...wanted];
      const worker = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
          try {
            const path = id.split('/').map(encodeURIComponent).join('/');
            const response = await this.fetchImpl(`${OPENROUTER_API}/models/${path}/endpoints`, {
              headers: { accept: 'application/json', authorization: `Bearer ${openrouterKey}` },
              signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (!response.ok) {
              failures += 1;
              continue;
            }
            this.speeds.data.set(id, {
              ...readEndpoints(await response.json()),
              fetched: this.now(),
            });
          } catch {
            failures += 1;
          }
        }
      };
      await Promise.all(Array.from({ length: SPEED_CONCURRENCY }, worker));
      if (failures === wanted.length) state.retryAt = this.now() + this.retryMs;
      this.speeds.fetched = this.now();
      this.save('openrouter-speed', this.speeds.fetched, Object.fromEntries(this.speeds.data));
    })().finally(() => {
      state.inflight = null;
    });
    return state.inflight;
  }

  refresh(openrouterKey: string | null | undefined, models: RankableModel[]): Promise<void> {
    if (this.currentMode() !== 'measured') return Promise.resolve();
    return Promise.resolve(this.refreshAa())
      .then(() => this.refreshSpeeds(openrouterKey, models))
      .catch(() => {});
  }

  rank<Model extends RankableModel>(models: Model[]): ModelRanking | null {
    if (this.currentMode() !== 'measured' || !this.aa.data.length) return null;
    const speeds = new Map(
      [...this.speeds.data].filter(([, v]) => this.now() - v.fetched < 7 * DAY),
    );
    return rankModels(models, { aa: this.aa.data, speeds });
  }
}
