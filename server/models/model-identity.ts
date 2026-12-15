import { OPENROUTER } from './openrouter.ts';
import type { ModelRef } from './model-ref.ts';

export type ModelIdentity = { provider?: unknown; id?: unknown; canonicalSlug?: unknown };
export type RouteCandidate = {
  provider: string;
  id: string;
  name?: unknown;
  canonicalSlug?: unknown;
  payPerUse?: boolean;
};

const FIRST_PARTY = new Map([
  ['openai', 'openai'],
  ['openai-codex', 'openai'],
]);
const ROUTE_NAMES = new Map([
  ['openai', 'ChatGPT'],
  ['openai-codex', 'ChatGPT (Codex)'],
  [OPENROUTER, 'OpenRouter'],
]);

const LAB_ID = /^[a-z0-9][a-z0-9._-]{0,150}$/;
const ROUTER_ID = /^([a-z0-9][a-z0-9-]{0,60})\/([a-z0-9][a-z0-9._-]{0,150})$/;
const DATED = /^(.+)-(?:\d{8}|\d{4}-\d{2}-\d{2})$/;
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const moving = (id: string) => /(?:^|[-/])latest$/.test(id);

export function canonicalModel(entry: ModelIdentity | null | undefined): string | null {
  if (!entry || typeof entry !== 'object') return null;
  const { provider, id, canonicalSlug } = entry;
  if (
    typeof provider !== 'string' ||
    typeof id !== 'string' ||
    FORBIDDEN.has(provider) ||
    FORBIDDEN.has(id) ||
    moving(id)
  )
    return null;
  const lab = FIRST_PARTY.get(provider);
  if (lab) return LAB_ID.test(id) && !FORBIDDEN.has(id) ? `${lab}/${id}` : null;
  if (provider !== OPENROUTER) return null;
  const parts = ROUTER_ID.exec(id);
  if (!parts || FORBIDDEN.has(parts[2]!) || typeof canonicalSlug !== 'string') return null;
  return canonicalSlug === id || DATED.exec(canonicalSlug)?.[1] === id ? id : null;
}

function nameKey(name: unknown): string {
  if (typeof name !== 'string') return '';
  const split = name.indexOf(': ');
  return (split > 0 ? name.slice(split + 2) : name).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function sameModelRoutes(primary: RouteCandidate, candidates: RouteCandidate[]): ModelRef[] {
  const canonical = canonicalModel(primary);
  if (!canonical || !Array.isArray(candidates)) return [];
  const want = nameKey(primary.name);
  const byProvider = new Map<string, RouteCandidate[]>();
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || candidate.provider === primary.provider)
      continue;
    if (canonicalModel(candidate) !== canonical) continue;
    if (want && nameKey(candidate.name) && nameKey(candidate.name) !== want) continue;
    byProvider.set(candidate.provider, [...(byProvider.get(candidate.provider) ?? []), candidate]);
  }
  const found = [...byProvider.values()]
    .filter((list) => list.length === 1)
    .map((list) => list[0]!);
  const rank = (candidate: RouteCandidate) => (candidate.payPerUse ? 2 : 0);
  return found
    .map((candidate, index) => ({ candidate, index }))
    .sort((a, b) => rank(a.candidate) - rank(b.candidate) || a.index - b.index)
    .map(({ candidate }) => ({ provider: candidate.provider, model: candidate.id }));
}

export function routeName(provider: string): string {
  return ROUTE_NAMES.get(provider) ?? provider;
}
