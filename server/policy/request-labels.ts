import { normalizeLabel } from '../trust/index.ts';
import type { LabelsInput } from '../trust/index.ts';
import type { CrossingSubject, CardLabels } from './policy-records.ts';

const isLabel = (value: LabelsInput | null): boolean =>
  !!value &&
  typeof value === 'object' &&
  ['trusted', 'untrusted'].includes(value.integrity as string) &&
  ['public', 'private', 'secret'].includes(value.confidentiality as string);
export function jobTrustLabels(
  job: Pick<CrossingSubject, 'labels' | 'untrusted'> | null | undefined,
): CardLabels {
  let stored: LabelsInput | null = null;
  try {
    stored = typeof job?.labels === 'string' ? JSON.parse(job.labels) : null;
  } catch {
    stored = null;
  }
  const label = normalizeLabel(stored);
  const sources = stored && Array.isArray(stored.sources) ? stored.sources : [];
  const unknown = job?.untrusted !== 1 && !isLabel(stored);
  return {
    integrity: job?.untrusted === 1 ? 'untrusted' : label.integrity,
    confidentiality: label.confidentiality,
    sources,
    ...(unknown ? { unknown: true } : {}),
  };
}
export const markedRequest = (
  trust: { labels?: LabelsInput | null; untrusted?: unknown } | null | undefined,
): boolean => trust?.untrusted === true || normalizeLabel(trust?.labels).integrity === 'untrusted';
