import type { Milliseconds } from './model-ref.ts';

export const TIER_SIZE = 5;

export type AaRow = {
  slug?: unknown;
  name?: unknown;
  model_creator?: { slug?: unknown; name?: unknown } | null;
  evaluations?: { artificial_analysis_intelligence_index?: unknown } | null;
  performance?: {
    median_output_tokens_per_second?: unknown;
    median_time_to_first_token_seconds?: unknown;
  } | null;
  median_output_tokens_per_second?: unknown;
  median_time_to_first_token_seconds?: unknown;
};

export type AaModel = {
  slug: string;
  name: string;
  creator: string[];
  intelligence: number | null;
  tokensPerSecond: number | null;
  firstTokenSeconds: number | null;
};

export type OpenRouterEndpoint = {
  status?: unknown;
  throughput_last_30m?: { p50?: unknown } | null;
  latency_last_30m?: { p50?: unknown } | null;
};

export type EndpointsBody =
  | { data?: { endpoints?: OpenRouterEndpoint[] } | null }
  | null
  | undefined;

export type ModelSpeed = { tokensPerSecond: number | null; latencyMs: Milliseconds | null };

export type RankableModel = {
  id: string;
  hidden?: boolean;
  price?: { input?: number | null; output?: number | null } | null;
};

export type RankEvidence = {
  intelligence: number | null;
  tokensPerSecond: number | null;
  speedSource: 'openrouter' | 'artificialanalysis' | null;
  firstTokenSeconds: number | null;
};

export type Measured<Model> = RankEvidence & { model: Model };

export type Scored<Model> = Measured<Model> & { intelligence: number };

export type ModelRanking = {
  strongest: string[];
  fast: string[];
  floor: number;
  evidence: Map<string, RankEvidence>;
  unmatched: { id: string; reason: string }[];
};

export type ModelMatches = { matched: Map<string, AaModel>; unmatched: ModelRanking['unmatched'] };

export const finite = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export const positive = (value: unknown) => {
  const n = finite(value);
  return n !== null && n > 0 ? n : null;
};

export const word = (value: unknown) =>
  typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9]/g, '') : '';

export const median = (values: (number | null)[]): number | null => {
  const sorted = values.filter((v) => v !== null).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

export function readAaModel(row: AaRow | null | undefined): AaModel | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const slug = typeof row.slug === 'string' && row.slug.length <= 200 ? row.slug : null;
  if (!slug) return null;
  const creator: { slug?: unknown; name?: unknown } =
    row.model_creator && typeof row.model_creator === 'object' ? row.model_creator : {};
  return {
    slug,
    name: typeof row.name === 'string' ? row.name.slice(0, 200) : slug,
    creator: [creator.slug, creator.name]
      .filter((v) => typeof v === 'string')
      .map(word)
      .filter(Boolean),
    intelligence: finite(row.evaluations?.artificial_analysis_intelligence_index),
    tokensPerSecond: positive(
      row.performance?.median_output_tokens_per_second ?? row.median_output_tokens_per_second,
    ),
    firstTokenSeconds: positive(
      row.performance?.median_time_to_first_token_seconds ?? row.median_time_to_first_token_seconds,
    ),
  };
}

export function modelKey(slug: string): string {
  const tokens = slug
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return `${tokens
    .filter((t) => !/^\d+$/.test(t))
    .sort()
    .join(' ')}|${tokens
    .filter((t) => /^\d+$/.test(t))
    .map(Number)
    .join('.')}`;
}

export const sameMaker = (author: string, creators: string[]) =>
  creators.some((c) => author === c || author.startsWith(c));

export function matchModels(ids: string[], aaModels: AaModel[]): ModelMatches {
  const byKey = new Map<string, AaModel[]>();
  for (const model of aaModels) {
    const key = modelKey(model.slug);
    byKey.set(key, [...(byKey.get(key) ?? []), model]);
  }
  const matched = new Map<string, AaModel>(),
    unmatched: ModelRanking['unmatched'] = [];
  for (const id of ids) {
    const slash = id.indexOf('/');
    const author = word(id.slice(0, slash)),
      slug = id.slice(slash + 1).replace(/^~/, '');
    const fits = (byKey.get(modelKey(slug)) ?? []).filter((model) =>
      sameMaker(author, model.creator),
    );
    if (fits.length === 1) matched.set(id, fits[0]!);
    else
      unmatched.push({
        id,
        reason: fits.length ? 'ambiguous' : 'not listed by Artificial Analysis',
      });
  }
  return { matched, unmatched };
}

export function readEndpoints(body: EndpointsBody): ModelSpeed {
  const endpoints = Array.isArray(body?.data?.endpoints) ? body.data.endpoints : [];
  const healthy = endpoints.filter(
    (e) => e && typeof e === 'object' && (e.status === 0 || e.status === undefined),
  );
  return {
    tokensPerSecond: median(healthy.map((e) => positive(e.throughput_last_30m?.p50))),
    latencyMs: median(healthy.map((e) => positive(e.latency_last_30m?.p50))),
  };
}

export const blended = (model: RankableModel) => {
  const input = model.price?.input,
    output = model.price?.output;
  return typeof input === 'number' && typeof output === 'number'
    ? (3 * input + output) / 4
    : Number.POSITIVE_INFINITY;
};

export function rankModels<Model extends RankableModel>(
  models: Model[],
  { aa = [], speeds = new Map() }: { aa?: AaModel[]; speeds?: Map<string, ModelSpeed> } = {},
): ModelRanking | null {
  const candidates = models.filter((model) => !model.hidden);
  const { matched, unmatched } = matchModels(
    candidates.map((model) => model.id),
    aa,
  );
  const measured = candidates.map((model): Measured<Model> => {
    const row = matched.get(model.id);
    const speed = speeds.get(model.id);
    const openrouterSpeed = positive(speed?.tokensPerSecond);
    return {
      model,
      intelligence: row?.intelligence ?? null,
      tokensPerSecond: openrouterSpeed ?? row?.tokensPerSecond ?? null,
      speedSource:
        openrouterSpeed !== null
          ? 'openrouter'
          : row?.tokensPerSecond
            ? 'artificialanalysis'
            : null,
      firstTokenSeconds: speed?.latencyMs
        ? speed.latencyMs / 1000
        : (row?.firstTokenSeconds ?? null),
    };
  });
  const scored = measured.filter((m): m is Scored<Model> => m.intelligence !== null);
  if (!scored.length) return null;
  const byPrice = (a: Measured<Model>, b: Measured<Model>) =>
    blended(a.model) - blended(b.model) || a.model.id.localeCompare(b.model.id);
  const strongest = [...scored]
    .sort((a, b) => b.intelligence - a.intelligence || byPrice(a, b))
    .slice(0, TIER_SIZE);
  const floor = median(scored.map((m) => m.intelligence))!;
  const taken = new Set(strongest.map((m) => m.model.id));
  const fast = scored
    .filter(
      (m): m is Scored<Model> & { tokensPerSecond: number } =>
        !taken.has(m.model.id) && m.intelligence >= floor && m.tokensPerSecond !== null,
    )
    .sort((a, b) => b.tokensPerSecond - a.tokensPerSecond || byPrice(a, b))
    .slice(0, TIER_SIZE);
  const evidence = new Map(
    measured
      .filter((m) => m.intelligence !== null || m.tokensPerSecond !== null)
      .map((m) => [
        m.model.id,
        {
          intelligence: m.intelligence,
          tokensPerSecond: m.tokensPerSecond === null ? null : Math.round(m.tokensPerSecond),
          speedSource: m.speedSource,
          firstTokenSeconds:
            m.firstTokenSeconds === null ? null : Number(m.firstTokenSeconds.toFixed(2)),
        },
      ]),
  );
  return {
    strongest: strongest.map((m) => m.model.id),
    fast: fast.map((m) => m.model.id),
    floor,
    evidence,
    unmatched,
  };
}
