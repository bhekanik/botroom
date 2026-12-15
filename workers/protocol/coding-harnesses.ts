export const CODING_CLIS = Object.freeze([
  'claude',
  'codex',
  'opencode',
  'cursor',
  'pi',
  'gemini',
  'aider',
] as const);

export const CODING_HARNESS_LIMITS = Object.freeze({
  projects: 30,
  models: 20,
  clis: 20,
  engineModels: 40,
  titleChars: 120,
  pathChars: 300,
  providerChars: 120,
  modelChars: 120,
  versionChars: 40,
});

export type T3CodeProjectSummary = {
  title: string;
  path: string;
  defaultProvider?: string;
  defaultModel?: string;
};

export type T3CodeModelSummary = {
  provider: string;
  model: string;
};

export type T3CodeInventory = {
  ready: boolean;
  version?: string;
  projects?: T3CodeProjectSummary[];
  models?: T3CodeModelSummary[];
};

export type CodingHarnessesInventory = {
  clis: string[];
};

export type EngineInventoryEntry = {
  authenticated: boolean;
  version?: string;
  models?: string[];
};

const CONTROL = /[\x00-\x1f\x7f]/;
const VERSION = /^[0-9A-Za-z._-]{1,40}$/;
const PROVIDER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,119}$/;
const CLI_NAME = /^[a-zA-Z0-9_.-]{1,40}$/;
const ENGINE_NAMES: ReadonlySet<string> = new Set(['codex', 'claude']);

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text || text.length > max || CONTROL.test(text)) return undefined;
  return text;
}

function cleanProvider(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return PROVIDER.test(text) ? text : undefined;
}

function cleanModel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return MODEL.test(text) ? text : undefined;
}

export function sanitizeT3CodeProjects(value: unknown): T3CodeProjectSummary[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const out: T3CodeProjectSummary[] = [];
  for (const item of value) {
    if (out.length >= CODING_HARNESS_LIMITS.projects) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const title = cleanText(record.title, CODING_HARNESS_LIMITS.titleChars);
    const path = cleanText(record.path, CODING_HARNESS_LIMITS.pathChars);
    if (!title || !path || seen.has(path)) continue;
    seen.add(path);
    const defaultProvider = cleanProvider(record.defaultProvider);
    const defaultModel = cleanModel(record.defaultModel);
    out.push({
      title,
      path,
      ...(defaultProvider && defaultModel ? { defaultProvider, defaultModel } : {}),
    });
  }
  return out.length ? out : undefined;
}

export function sanitizeT3CodeModels(value: unknown): T3CodeModelSummary[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const out: T3CodeModelSummary[] = [];
  for (const item of value) {
    if (out.length >= CODING_HARNESS_LIMITS.models) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const provider = cleanProvider(record.provider);
    const model = cleanModel(record.model);
    if (!provider || !model) continue;
    const key = `${provider}/${model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ provider, model });
  }
  return out.length ? out : undefined;
}

export function sanitizeT3CodeInventory(value: unknown): T3CodeInventory | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.ready !== 'boolean') return undefined;
  const version =
    typeof record.version === 'string' && VERSION.test(record.version) ? record.version : undefined;
  const projects = sanitizeT3CodeProjects(record.projects);
  const models = sanitizeT3CodeModels(record.models);
  return {
    ready: record.ready,
    ...(version ? { version } : {}),
    ...(projects ? { projects } : {}),
    ...(models ? { models } : {}),
  };
}

export function sanitizeCodingHarnesses(value: unknown): CodingHarnessesInventory | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.clis)) return undefined;
  const clis = [
    ...new Set(
      record.clis.filter((item): item is string => typeof item === 'string' && CLI_NAME.test(item)),
    ),
  ]
    .sort()
    .slice(0, CODING_HARNESS_LIMITS.clis);
  return clis.length ? { clis } : undefined;
}

export function sanitizeEnginesInventory(
  value: unknown,
): Record<string, EngineInventoryEntry> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, EngineInventoryEntry> = {};
  for (const [name, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!ENGINE_NAMES.has(name) || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    if (typeof record.authenticated !== 'boolean') continue;
    const version =
      typeof record.version === 'string' && VERSION.test(record.version)
        ? record.version
        : undefined;
    const models = Array.isArray(record.models)
      ? [
          ...new Set(
            record.models
              .map((entry) => cleanModel(entry))
              .filter((entry): entry is string => entry !== undefined),
          ),
        ].slice(0, CODING_HARNESS_LIMITS.engineModels)
      : undefined;
    out[name] = {
      authenticated: record.authenticated,
      ...(version ? { version } : {}),
      ...(models?.length ? { models } : {}),
    };
  }
  return Object.keys(out).length ? out : undefined;
}
