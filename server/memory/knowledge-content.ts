import { createHash } from 'node:crypto';

import { sensitive } from '../trust/index.ts';

import type { NoteContent } from './knowledge-types.ts';

export const opaque = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export function object(
  value: unknown,
  keys: readonly string[],
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    throw new Error('Unsupported knowledge fields.');
}

export function text(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new Error(`Invalid knowledge ${label}.`);
  return value.trim();
}

export const fields = [
  'title',
  'body',
  'type',
  'tags',
  'links',
  'claim',
  'eventTime',
  'validFrom',
  'validUntil',
  'confidence',
  'sensitivity',
] as const;

export function content(input: unknown): NoteContent {
  object(input, fields);
  const out = {
    title: text(input.title, 120, 'title'),
    body: text(input.body, 8000, 'body'),
    type: input.type ?? 'fact',
    tags: input.tags ?? [],
    links: input.links ?? [],
    claim: input.claim ?? 'observation',
    eventTime: input.eventTime ?? null,
    validFrom: input.validFrom ?? null,
    validUntil: input.validUntil ?? null,
    confidence: input.confidence ?? 1,
    sensitivity: input.sensitivity ?? 'ordinary',
  } as NoteContent;
  out.body = input.body as string;
  if (
    !['fact', 'concept', 'project', 'synthesis'].includes(out.type) ||
    !['observation', 'inference', 'commitment'].includes(out.claim) ||
    !['ordinary', 'sensitive'].includes(out.sensitivity)
  )
    throw new Error('Invalid knowledge classification.');
  if (
    !Array.isArray(out.tags) ||
    out.tags.length > 16 ||
    out.tags.some(
      (t) =>
        typeof t !== 'string' ||
        !/^[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*$/u.test(t) ||
        t.length > 100,
    )
  )
    throw new Error('Invalid hierarchical tags.');
  if (
    !Array.isArray(out.links) ||
    out.links.length > 16 ||
    out.links.some((l) => {
      object(l, ['type', 'id']);
      return (
        !['related', 'supports', 'contradicts', 'supersedes'].includes(l.type) || !opaque.test(l.id)
      );
    })
  )
    throw new Error('Invalid typed links.');
  for (const key of ['eventTime', 'validFrom', 'validUntil'] as const)
    if (
      out[key] !== null &&
      (typeof out[key] !== 'string' ||
        out[key].length > 40 ||
        !Number.isFinite(Date.parse(out[key])))
    )
      throw new Error('Invalid knowledge time.');
  if (out.validFrom && out.validUntil && Date.parse(out.validFrom) > Date.parse(out.validUntil))
    throw new Error('Invalid validity interval.');
  if (
    typeof out.confidence !== 'number' ||
    !Number.isFinite(out.confidence) ||
    out.confidence < 0 ||
    out.confidence > 1
  )
    throw new Error('Invalid knowledge confidence.');
  if (sensitive(JSON.stringify(out)))
    throw new Error('Recognizable credential material cannot be captured as knowledge.');
  return out;
}

export const PERSONAL = '\u241E';

export const personalKey = (key: string, account: string) =>
  `${key.slice(0, 100)}${PERSONAL}${createHash('sha256').update(String(account)).digest('hex').slice(0, 12)}`;
