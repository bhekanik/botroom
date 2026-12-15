import type { Timestamp } from './units.ts';

export function object(value: unknown, keys: string[], label: string): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new Error(`Unsupported ${label} fields.`);
  return value as Record<string, unknown>;
}
export function text(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new Error(`${label} must be 1 to ${max} characters.`);
  return value.trim().replace(/\s+/g, ' ');
}
export function optional(value: unknown, max: number, label: string): string | null {
  if (value === undefined || value === null) return null;
  return text(value, max, label);
}
export function priority(value: unknown): number {
  const n = (value === undefined ? 1 : value) as number;
  if (!Number.isSafeInteger(n) || n < 0 || n > 3)
    throw new Error('Priority must be a whole number from 0 to 3.');
  return n;
}
export function when(value: unknown): Timestamp | null {
  if (value === undefined || value === null) return null;
  if (
    !Number.isSafeInteger(value) ||
    (value as number) <= 0 ||
    (value as number) > 8_640_000_000_000_000
  )
    throw new Error('nextActionAt/wakeAt must be an epoch-millisecond time.');
  return value as number;
}
