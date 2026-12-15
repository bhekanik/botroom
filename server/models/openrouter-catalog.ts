import { openRouterCost } from '@earendil-works/pi-ai/providers/openrouter-api';
import type { Model, ModelCost, ThinkingLevelMap } from '@earendil-works/pi-ai';
import type { OpenRouterModel } from '@earendil-works/pi-ai/providers/openrouter-api';
import type { InputKind, PiModel } from './model-ref.ts';

export type Tier = 'fast' | 'strongest';
type Family = { tier: Tier; family: string; patterns: RegExp[] };
export type OpenRouterEntry = OpenRouterModel & {
  name?: unknown;
  created?: number;
  supported_parameters?: unknown;
  canonical_slug?: unknown;
  architecture?: {
    input_modalities?: unknown;
    output_modalities?: unknown;
  };
  endpoints?: unknown;
  reasoning?: {
    mandatory?: unknown;
    supported_efforts?: unknown;
  };
};
type PerMillion = number | null;
export type OpenRouterChoice = {
  provider: 'openrouter';
  id: string;
  name: string;
  lab: string;
  input: InputKind[];
  payPerUse: true;
  price: { input: PerMillion; output: PerMillion; cacheRead?: PerMillion };
  contextWindow: number | null;
  created: number;
  hidden: boolean;
};
export type TieredChoice = OpenRouterChoice & { tier: Tier | null; family?: string | null };
export type OpenRouterList = { curated: TieredChoice[]; others: TieredChoice[] };

const OPENROUTER_API = 'https://openrouter.ai/api/v1';
const IMAGE_RESIZE = Object.freeze({
  maxWidth: 2000,
  maxHeight: 2000,
  maxBytes: 4_718_592,
  jpegQuality: 80,
});
const ZERO_COST: ModelCost = Object.freeze({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
});
const positiveInt = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;

export const FAMILIES: readonly Family[] = Object.freeze([
  { tier: 'fast', family: 'Grok', patterns: [/^x-ai\/grok-\d+(?:\.\d+)*(?:-fast)?$/] },
  { tier: 'fast', family: 'Gemini Flash', patterns: [/^google\/gemini-\d+(?:\.\d+)*-flash$/] },
  { tier: 'fast', family: 'GPT Luna', patterns: [/^openai\/gpt-\d+(?:\.\d+)*-luna$/] },
  { tier: 'fast', family: 'Claude Haiku', patterns: [/^anthropic\/claude-haiku-\d+(?:\.\d+)*$/] },
  {
    tier: 'strongest',
    family: 'Claude Opus',
    patterns: [/^anthropic\/claude-opus-\d+(?:\.\d+)*$/],
  },
  {
    tier: 'strongest',
    family: 'Claude Sonnet',
    patterns: [/^anthropic\/claude-sonnet-\d+(?:\.\d+)*$/],
  },
  {
    tier: 'strongest',
    family: 'Gemini',
    patterns: [/^google\/gemini-\d+(?:\.\d+)*-(?!flash$|lite$)[a-z]+$/],
  },
  { tier: 'strongest', family: 'GPT Sol', patterns: [/^openai\/gpt-\d+(?:\.\d+)*-sol$/] },
  { tier: 'strongest', family: 'Grok', patterns: [/^x-ai\/grok-\d+(?:\.\d+)*$/] },
]);

export function hiddenVariant(id: string): boolean {
  return (
    id.includes(':') ||
    /-(preview|beta|exp|experimental)(-|$)/.test(id) ||
    /-\d{4}-\d{2}-\d{2}$/.test(id) ||
    /-\d{4}$/.test(id)
  );
}
const unusable = (id: string) => /:batch$/.test(id);

const perMillion = (value: string | undefined): PerMillion => {
  const n = Number.parseFloat(value ?? '');
  return n >= 0 ? Number((n * 1_000_000).toFixed(6)) : null;
};

function thinkingMapOf(entry: OpenRouterEntry, reasoning: boolean): ThinkingLevelMap | undefined {
  if (!reasoning) return undefined;
  const mandatory = entry.reasoning?.mandatory === true;
  if (Array.isArray(entry.reasoning?.supported_efforts)) {
    const efforts = new Set(
      entry.reasoning.supported_efforts.filter(
        (value): value is string => typeof value === 'string',
      ),
    );
    if (efforts.size > 0) {
      return {
        off: mandatory ? null : 'none',
        minimal: efforts.has('minimal') ? 'minimal' : null,
        low: efforts.has('low') ? 'low' : null,
        medium: efforts.has('medium') ? 'medium' : null,
        high: efforts.has('high') ? 'high' : null,
        xhigh: efforts.has('xhigh') ? 'xhigh' : null,
        max: efforts.has('max') ? 'max' : null,
      };
    }
  }
  if (mandatory) {
    return {
      off: null,
      minimal: null,
      low: 'low',
      medium: 'medium',
      high: 'high',
      xhigh: null,
      max: null,
    };
  }
  return undefined;
}

export function openRouterModelFromEntry(entry: OpenRouterEntry): PiModel | null {
  if (
    !entry ||
    typeof entry !== 'object' ||
    typeof entry.id !== 'string' ||
    !entry.id ||
    entry.id.length > 200 ||
    unusable(entry.id)
  )
    return null;
  if (!Array.isArray(entry.supported_parameters) || !entry.supported_parameters.includes('tools'))
    return null;
  const output = entry.architecture?.output_modalities;
  if (
    Array.isArray(output) &&
    (!output.includes('text') || output.includes('image') || output.includes('audio'))
  )
    return null;
  if (Array.isArray(entry.endpoints) && !entry.endpoints.includes('/api/v1/chat/completions'))
    return null;
  const contextWindow =
    positiveInt(entry.top_provider?.context_length) ?? positiveInt(entry.context_length);
  if (!contextWindow) return null;
  const maxTokens =
    positiveInt(entry.top_provider?.max_completion_tokens) ??
    Math.max(1024, Math.min(16_384, Math.floor(contextWindow / 4)));
  const input: InputKind[] = [];
  if (Array.isArray(entry.architecture?.input_modalities)) {
    if (entry.architecture.input_modalities.includes('text')) input.push('text');
    if (entry.architecture.input_modalities.includes('image')) input.push('image');
  }
  if (!input.length) input.push('text');
  const reasoning =
    entry.reasoning?.mandatory === true ||
    entry.supported_parameters.includes('reasoning') ||
    entry.supported_parameters.includes('reasoning_effort');
  const thinkingLevelMap = thinkingMapOf(entry, reasoning);
  const model: Model<'openai-completions'> = {
    type: 'chat',
    id: entry.id,
    name: typeof entry.name === 'string' && entry.name ? entry.name : entry.id,
    api: 'openai-completions',
    baseUrl: OPENROUTER_API,
    provider: 'openrouter',
    reasoning,
    ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
    input,
    cost: liveCost(entry) ?? ZERO_COST,
    contextWindow,
    maxTokens,
    compat: {
      supportsDeveloperRole: false,
      thinkingFormat: 'openrouter',
      supportsStrictMode: true,
      sendSessionAffinityHeaders: true,
    },
    inputLimits: {
      images: { resize: { ...IMAGE_RESIZE } },
    },
  };
  return model;
}

function catalogMaps(catalog: readonly PiModel[]) {
  const known = new Map<string, PiModel>();
  const nonChat = new Set<string>();
  for (const model of catalog) {
    if (model.provider !== 'openrouter') continue;
    if (model.type === undefined || model.type === 'chat') known.set(model.id, model);
    else nonChat.add(model.id);
  }
  return { known, nonChat };
}

function choice(entry: OpenRouterEntry, model: PiModel): OpenRouterChoice {
  const name = typeof entry.name === 'string' && entry.name ? entry.name : model.name || entry.id;
  const split = name.indexOf(': ');
  return {
    provider: 'openrouter',
    id: entry.id,
    name: split > 0 ? name.slice(split + 2) : name,
    lab: split > 0 ? name.slice(0, split) : entry.id.split('/')[0]!,
    input: (model.input || []).filter((value) => value === 'text' || value === 'image'),
    payPerUse: true,
    price: {
      input: perMillion(entry.pricing?.prompt),
      output: perMillion(entry.pricing?.completion),
      ...(perMillion(entry.pricing?.input_cache_read) !== null
        ? { cacheRead: perMillion(entry.pricing!.input_cache_read) }
        : {}),
    },
    contextWindow:
      entry.top_provider?.context_length || entry.context_length || model.contextWindow || null,
    created: Number.isFinite(entry.created) ? entry.created! : 0,
    hidden: hiddenVariant(entry.id),
  };
}

export function liveCost(entry: OpenRouterEntry | null | undefined): ModelCost | null {
  return entry?.pricing ? openRouterCost(entry.pricing) : null;
}

export function liveOpenRouterModels(
  entries: readonly (OpenRouterEntry | null | undefined)[] | null | undefined,
  catalog: readonly PiModel[],
): Map<string, PiModel> {
  const { known, nonChat } = catalogMaps(catalog);
  const synthesized = new Map<string, PiModel>();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string') continue;
    if (known.has(entry.id) || nonChat.has(entry.id)) continue;
    const model = openRouterModelFromEntry(entry);
    if (model) synthesized.set(entry.id, model);
  }
  return synthesized;
}

export function curateOpenRouter(
  entries: readonly (OpenRouterEntry | null | undefined)[] | null | undefined,
  catalog: readonly PiModel[],
): OpenRouterList {
  const { known, nonChat } = catalogMaps(catalog);
  const usable: OpenRouterChoice[] = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      typeof entry.id !== 'string' ||
      entry.id.length > 200 ||
      unusable(entry.id) ||
      nonChat.has(entry.id)
    )
      continue;
    const model = known.get(entry.id) ?? openRouterModelFromEntry(entry);
    if (!model) continue;
    if (Array.isArray(entry.supported_parameters) && !entry.supported_parameters.includes('tools'))
      continue;
    usable.push(choice(entry, model));
  }
  usable.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
  const taken = new Set<string>(),
    curated: TieredChoice[] = [];
  for (const family of FAMILIES) {
    for (const pattern of family.patterns) {
      const newest = usable.find((item) => !item.hidden && pattern.test(item.id));
      if (!newest) continue;
      if (!taken.has(newest.id)) {
        taken.add(newest.id);
        curated.push({ ...newest, tier: family.tier, family: family.family });
      }
      break;
    }
  }
  return {
    curated,
    others: usable.filter((item) => !taken.has(item.id)).map((item) => ({ ...item, tier: null })),
  };
}
