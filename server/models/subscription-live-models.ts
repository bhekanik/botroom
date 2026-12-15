import { isChatModel } from './model-curation.ts';
import type { Model, ThinkingLevelMap } from '@earendil-works/pi-ai';
import type { InputKind, PiModel } from './model-ref.ts';

export const OPENAI_MODELS_URL = 'https://api.openai.com/v1/models';

const DEFAULT_CONTEXT_WINDOW = 272_000;
const DEFAULT_MAX_TOKENS = 128_000;
const MAX_REQUEST_BYTES = 536_870_912;
const IMAGE_LIMITS = Object.freeze({
  maxPerRequest: 1500,
  resize: Object.freeze({
    maxWidth: 2000,
    maxHeight: 2000,
    maxBytes: 4_718_592,
    jpegQuality: 80,
  }),
});
const ZERO_COST = Object.freeze({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
});
const REASONING_FALLBACK = /^(?:gpt-[56]|o[134])(?:$|[-.])/i;

export type OpenAISubscriptionEntry = {
  slug?: unknown;
  id?: unknown;
  display_name?: unknown;
  visibility?: unknown;
  supported_in_api?: unknown;
  context_window?: unknown;
  input_modalities?: unknown;
  supported_reasoning_levels?: unknown;
  supports_reasoning_effort_updates?: unknown;
};

export type SubscriptionFetch = typeof globalThis.fetch;

const positiveInt = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;

function formatDisplayName(displayName: unknown, id: string): string {
  if (typeof displayName !== 'string' || !displayName.trim()) return id;
  return displayName.trim().replace(/^(GPT-\d+(?:\.\d+)*)-([A-Za-z])/, '$1 $2');
}

function thinkingMapOf(entry: OpenAISubscriptionEntry): {
  reasoning: boolean;
  thinkingLevelMap?: ThinkingLevelMap;
} {
  if (Array.isArray(entry.supported_reasoning_levels)) {
    const efforts = new Set<string>();
    for (const item of entry.supported_reasoning_levels) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as { effort?: unknown }).effort === 'string'
      )
        efforts.add((item as { effort: string }).effort);
    }
    if (efforts.size > 0) {
      return {
        reasoning: true,
        thinkingLevelMap: {
          off: efforts.has('none') ? 'none' : null,
          minimal: efforts.has('minimal') ? 'minimal' : null,
          low: efforts.has('low') ? 'low' : null,
          medium: efforts.has('medium') ? 'medium' : null,
          high: efforts.has('high') ? 'high' : null,
          xhigh: efforts.has('xhigh') ? 'xhigh' : null,
          max: efforts.has('max') ? 'max' : null,
        },
      };
    }
  }
  const id =
    typeof entry.slug === 'string' ? entry.slug : typeof entry.id === 'string' ? entry.id : '';
  return { reasoning: REASONING_FALLBACK.test(id) };
}

export function openAISubscriptionModelFromEntry(entry: OpenAISubscriptionEntry): PiModel | null {
  if (!entry || typeof entry !== 'object') return null;
  const id =
    typeof entry.slug === 'string' && entry.slug
      ? entry.slug
      : typeof entry.id === 'string' && entry.id
        ? entry.id
        : '';
  if (!id || id.length > 200 || !isChatModel(id)) return null;
  if (typeof entry.visibility === 'string' && entry.visibility !== 'list') return null;
  if (entry.supported_in_api === false) return null;
  const contextWindow = positiveInt(entry.context_window) ?? DEFAULT_CONTEXT_WINDOW;
  const maxTokens = Math.min(DEFAULT_MAX_TOKENS, contextWindow);
  const input: InputKind[] = [];
  if (Array.isArray(entry.input_modalities)) {
    if (entry.input_modalities.includes('text')) input.push('text');
    if (entry.input_modalities.includes('image')) input.push('image');
  } else {
    input.push('text', 'image');
  }
  if (!input.length) input.push('text');
  const { reasoning, thinkingLevelMap } = thinkingMapOf(entry);
  const model: Model<'openai-responses'> = {
    type: 'chat',
    id,
    name: formatDisplayName(entry.display_name, id),
    api: 'openai-responses',
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    reasoning,
    ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
    input,
    cost: { ...ZERO_COST },
    contextWindow,
    maxTokens,
    compat: {
      supportsStrictMode: true,
      supportsOpenAIGrammarTools: true,
      supportsAdditionalTools: true,
      supportsToolSearch: true,
      supportsMidConvoSystemMessages: true,
      supportsExplicitPromptCacheMode: true,
      supportsMidConvoEffort: entry.supports_reasoning_effort_updates === true,
    },
    inputLimits: {
      maxRequestBytes: MAX_REQUEST_BYTES,
      images: {
        maxPerRequest: IMAGE_LIMITS.maxPerRequest,
        resize: { ...IMAGE_LIMITS.resize },
      },
    },
  };
  return model;
}

export async function fetchLiveOpenAIModels(
  token: string,
  {
    fetch: fetchImpl = globalThis.fetch,
    timeoutMs = 5_000,
    signal,
  }: { fetch?: SubscriptionFetch; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<PiModel[] | null> {
  if (!token) return null;
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetchImpl(OPENAI_MODELS_URL, {
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
      },
      signal: combined,
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  let body: { models?: unknown; data?: unknown } | null;
  try {
    body = await response.json();
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object') return null;
  const raw = Array.isArray(body.models)
    ? body.models
    : Array.isArray(body.data)
      ? body.data
      : null;
  if (!raw) return null;
  const seen = new Set<string>(),
    models: PiModel[] = [];
  for (const entry of raw.slice(0, 500)) {
    const model = openAISubscriptionModelFromEntry(entry as OpenAISubscriptionEntry);
    if (!model || seen.has(model.id)) continue;
    seen.add(model.id);
    models.push(model);
  }
  return models;
}
