export const RECORD_COPY = {
  granted: 'You granted',
  allowed: 'You allowed',
  remembered: 'You always allowed',
  denied: 'You denied',
  expired: 'Timed out, not run',
  invalidated: 'No longer applies',
  cancelled: 'Cancelled',
  blocked: 'Blocked by your rule',
} as const;

export type RecordKind = keyof typeof RECORD_COPY;

const BY_STATUS = new Map<string, RecordKind>([
  ['approved', 'allowed'],
  ['applied', 'allowed'],
  ['allowed', 'allowed'],
  ['denied', 'denied'],
  ['expired', 'expired'],
  ['invalidated', 'invalidated'],
  ['cancelled', 'cancelled'],
]);
const KINDS: readonly RecordKind[] = [
  'granted',
  'allowed',
  'remembered',
  'denied',
  'expired',
  'invalidated',
  'cancelled',
  'blocked',
];
const BY_VERB = new Map<string, RecordKind>(KINDS.map((kind) => [RECORD_COPY[kind], kind]));

export function settledKind(
  status: string,
  accepted: string | null,
  flags: { granted?: boolean; remembered?: boolean } = {},
): RecordKind | null {
  const local = accepted ? (BY_VERB.get(accepted) ?? null) : null;
  if (status === 'pending') return local;
  const kind = BY_STATUS.get(status) ?? null;
  if (kind !== 'allowed') return kind;
  if (flags.granted || local === 'granted') return 'granted';
  if (flags.remembered || local === 'remembered') return 'remembered';
  return 'allowed';
}

export const recordNamesWhat = (kind: RecordKind) =>
  kind !== 'expired' && kind !== 'invalidated' && kind !== 'cancelled';
