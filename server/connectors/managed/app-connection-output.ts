const INLINE_BYTES = 30_000;
export function findString(value: unknown, keys: readonly string[], depth = 4): string | null {
  if (!value || typeof value !== 'object' || depth < 0) return null;
  for (const key of keys) {
    const found = (value as Record<string, unknown>)[key];
    if (typeof found === 'string' && found) return found;
  }
  for (const inner of Object.values(value)) {
    const found = findString(inner, keys, depth - 1);
    if (found) return found;
  }
  return null;
}
export function bounded(data: unknown): { data: unknown; truncated: boolean } {
  const text = JSON.stringify(data ?? null);
  if (Buffer.byteLength(text) <= INLINE_BYTES) return { data: data ?? null, truncated: false };
  return { data: Buffer.from(text).subarray(0, INLINE_BYTES).toString('utf8'), truncated: true };
}
