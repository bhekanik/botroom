import type {
  Vocabulary,
  Integrity,
  Confidentiality,
  TrustLabel,
  RunLabels,
  LabelSource,
  SourceInput,
} from './trust-types.ts';

import { isObject } from './trust-values.ts';

export const INTEGRITY = Object.freeze(['trusted', 'untrusted']) as Vocabulary<Integrity>;

export const CONFIDENTIALITY = Object.freeze([
  'public',
  'private',
  'secret',
]) as Vocabulary<Confidentiality>;

export const DEFAULT_LABEL: Readonly<TrustLabel> = Object.freeze({
  integrity: 'untrusted',
  confidentiality: 'private',
});

export const CLEAN_LABEL = Object.freeze({
  integrity: 'trusted',
  confidentiality: 'public',
  sources: Object.freeze([]),
});

export function normalizeLabel(value: unknown): TrustLabel {
  if (
    !isObject(value) ||
    !INTEGRITY.includes(value.integrity) ||
    !CONFIDENTIALITY.includes(value.confidentiality)
  )
    return { ...DEFAULT_LABEL };
  return { integrity: value.integrity, confidentiality: value.confidentiality };
}

export function joinLabels(...labels: unknown[]): TrustLabel {
  if (!labels.length) return { ...DEFAULT_LABEL };
  return labels.map(normalizeLabel).reduce((joined, label) => ({
    integrity:
      joined.integrity === 'untrusted' || label.integrity === 'untrusted' ? 'untrusted' : 'trusted',
    confidentiality:
      CONFIDENTIALITY[
        Math.max(
          CONFIDENTIALITY.indexOf(joined.confidentiality),
          CONFIDENTIALITY.indexOf(label.confidentiality),
        )
      ]!,
  }));
}

export function accumulateLabels(
  previous:
    | { integrity?: unknown; confidentiality?: unknown; sources?: readonly unknown[] | null }
    | null
    | undefined,
  {
    integrity,
    confidentiality,
    sources = [],
  }: { integrity?: unknown; confidentiality?: unknown; sources?: unknown[] } = {},
  at = 0,
): RunLabels {
  const joined = previous
    ? joinLabels(previous, { integrity, confidentiality })
    : joinLabels({ integrity, confidentiality });
  const byId = new Map<string, LabelSource>();
  for (const source of [
    ...(previous?.sources ?? []),
    ...(Array.isArray(sources) ? sources : []),
  ] as (SourceInput | null | undefined)[]) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
    if (
      typeof source.kind !== 'string' ||
      !source.kind ||
      typeof source.name !== 'string' ||
      !source.name
    )
      continue;
    const id = String(source.id ?? '').slice(0, 200);
    if (!id) continue;
    let url: string | null = null;
    if (typeof source.url === 'string' && source.url.length <= 2048) {
      try {
        const parsed = new URL(source.url);
        if (parsed.protocol === 'https:') url = parsed.href;
      } catch {
        url = null;
      }
    }
    byId.set(`${source.kind}\0${id}`, {
      kind: source.kind.slice(0, 60),
      id,
      name: source.name.slice(0, 120),
      at: Number.isFinite(source.at) ? (source.at as number) : at,
      ...(url ? { url } : {}),
    });
  }
  return {
    integrity: joined.integrity,
    confidentiality: joined.confidentiality,
    sources: [...byId.values()],
  };
}
