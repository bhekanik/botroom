import { createHash } from 'node:crypto';
import type { UncheckedFields } from './policy-records.ts';
import type { ToolArgs } from './tool-sinks.ts';

export const hash = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical((value as UncheckedFields)[key])]),
  );
}
const keyArgs = (name: string, args: ToolArgs | null | undefined) => {
  if (name !== 'cloud_action' || !args || typeof args !== 'object' || Array.isArray(args))
    return args ?? {};
  const { jobId: _lease, ...step } = args;
  return step;
};
export const toolCallKey = (
  name: string,
  args: ToolArgs | null | undefined,
  page: unknown = null,
): string =>
  hash(
    page === null
      ? { name, args: canonical(keyArgs(name, args)) }
      : { name, args: canonical(keyArgs(name, args)), page: canonical(page) },
  );
