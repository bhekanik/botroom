export const NATIVE_LEASE_CAPABILITY = 'native-lease:codex-v1';

export type EngineProgress = { engine: 'codex'; sessionId: string; turnId: string; itemId: string };
export type NativeLeaseWitness = {
  jobId: string;
  generation: number;
  cursor: string;
  revision: number;
  authorityExpiresAt: number;
  runtimeLeaseExpiresAt: number;
};

export function sameNativeLease(left: NativeLeaseWitness, right: NativeLeaseWitness): boolean {
  return (
    left.jobId === right.jobId &&
    left.generation === right.generation &&
    left.cursor === right.cursor &&
    left.revision === right.revision &&
    left.authorityExpiresAt === right.authorityExpiresAt &&
    left.runtimeLeaseExpiresAt === right.runtimeLeaseExpiresAt
  );
}

export function parseNativeLeaseWitness(value: unknown): NativeLeaseWitness | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (
    typeof input.jobId !== 'string' ||
    input.jobId.length < 1 ||
    input.jobId.length > 200 ||
    typeof input.cursor !== 'string' ||
    input.cursor.length > 2000 ||
    typeof input.generation !== 'number' ||
    !Number.isSafeInteger(input.generation) ||
    input.generation < 1 ||
    typeof input.revision !== 'number' ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    typeof input.authorityExpiresAt !== 'number' ||
    !Number.isSafeInteger(input.authorityExpiresAt) ||
    typeof input.runtimeLeaseExpiresAt !== 'number' ||
    !Number.isSafeInteger(input.runtimeLeaseExpiresAt) ||
    input.runtimeLeaseExpiresAt > input.authorityExpiresAt
  )
    return null;
  return {
    jobId: input.jobId,
    generation: input.generation,
    cursor: input.cursor,
    revision: input.revision,
    authorityExpiresAt: input.authorityExpiresAt,
    runtimeLeaseExpiresAt: input.runtimeLeaseExpiresAt,
  };
}

export function progressCursor(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const progress = value as Partial<EngineProgress>;
  if (progress.engine !== 'codex') return null;
  const parts = [progress.sessionId, progress.turnId, progress.itemId];
  return parts.every(
    (part) =>
      typeof part === 'string' &&
      part.length > 0 &&
      part.length <= 200 &&
      !/[\x00-\x1f]/.test(part),
  )
    ? JSON.stringify(parts)
    : null;
}

export class RuntimeLease {
  expiresAt: number;
  readonly authorityExpiresAt: number;
  private listeners = new Set<() => void>();

  constructor(expiresAt: number, authorityExpiresAt: number) {
    this.expiresAt = expiresAt;
    this.authorityExpiresAt = authorityExpiresAt;
  }

  accept(expiresAt: number): boolean {
    if (
      !Number.isSafeInteger(expiresAt) ||
      this.expiresAt <= Date.now() ||
      expiresAt <= this.expiresAt ||
      expiresAt > this.authorityExpiresAt
    )
      return false;
    this.expiresAt = expiresAt;
    for (const listener of this.listeners) listener();
    return true;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
