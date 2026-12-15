import { notOffered } from './custom-provider-identity.ts';

export const MAX_FILTER = 50;

export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/+@-]{0,199}$/;

export const PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/+@-]{0,198}\/\*$/;

export const RESERVED_NAMES = new Set(['openrouter', 'chatgpt', 'openai', 'subscription']);

export const DEFAULT_CONTEXT = 128_000;

export type ModelFilter = string[];

export type CheckedAddress = { baseUrl: string; reachVia: string | null };

export type ServerModel =
  | {
      id?: unknown;
      architecture?: { input_modalities?: unknown } | null;
      input_modalities?: unknown;
      context_length?: number;
      context_window?: number;
      max_model_len?: number;
      top_provider?: { context_length?: number } | null;
    }
  | null
  | undefined;

export type ListedModel = { id: string; contextWindow: number | null; vision: boolean | null };

export function parseFilter(value: unknown): ModelFilter {
  if (value === undefined || value === null || value === '') return [];
  const items = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[\s,]+/)
      : null;
  if (!items) throw new Error('The model filter is a list of model ids and prefix/* patterns.');
  const clean: ModelFilter = [];
  for (const item of items) {
    if (typeof item !== 'string')
      throw new Error('The model filter is a list of model ids and prefix/* patterns.');
    const pattern = item.trim();
    if (!pattern) continue;
    if (pattern === '*') throw new Error('Leave the filter empty to allow every model.');
    if (!PATTERN.test(pattern) && !MODEL_ID.test(pattern))
      throw new Error(
        `“${pattern.slice(0, 60)}” isn’t a model id or a prefix/* pattern. Use openrouter/* or an exact model id.`,
      );
    if (!clean.includes(pattern)) clean.push(pattern);
  }
  if (clean.length > MAX_FILTER) throw new Error(`Use at most ${MAX_FILTER} filter patterns.`);
  return clean;
}

export const matchesFilter = (filter: ModelFilter, id: string) =>
  filter.length === 0 ||
  filter.some((pattern) =>
    pattern.endsWith('/*') ? id.startsWith(pattern.slice(0, -1)) : id === pattern,
  );

export function checkName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim())
    throw new Error('Name this provider, like Home gateway.');
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length > 40) throw new Error('Use a name of at most 40 characters.');
  if (RESERVED_NAMES.has(name.toLowerCase()))
    throw new Error(`${name} is already a model provider in Botroom. Choose another name.`);
  return name;
}

export function checkKey(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Paste the provider’s API key.');
  const key = value.trim();
  if (key.length > 500 || /\s/.test(key))
    throw new Error('That doesn’t look like an API key. Paste just the key.');
  return key;
}

export function checkModelId(value: unknown): string {
  if (typeof value !== 'string' || !MODEL_ID.test(value.trim()))
    throw new Error('Enter a model id, like openrouter/x-ai/grok-4.7.');
  return value.trim();
}

export const positiveInt = (value: number | null | undefined) =>
  Number.isSafeInteger(value) && value! >= 512 ? Math.min(value!, 4_000_000) : null;

export function entryOf(entry: ServerModel): ListedModel | null {
  if (
    !entry ||
    typeof entry !== 'object' ||
    typeof entry.id !== 'string' ||
    !MODEL_ID.test(entry.id)
  )
    return null;
  const modalities = entry.architecture?.input_modalities ?? entry.input_modalities;
  return {
    id: entry.id,
    contextWindow:
      positiveInt(entry.context_length) ??
      positiveInt(entry.context_window) ??
      positiveInt(entry.max_model_len) ??
      positiveInt(entry.top_provider?.context_length),
    vision: Array.isArray(modalities) ? modalities.includes('image') : null,
  };
}

export class TestFailure extends Error {
  declare notOffered: boolean;
  constructor(message: string, { notOffered = false }: { notOffered?: boolean } = {}) {
    super(message);
    this.notOffered = notOffered;
  }
}
