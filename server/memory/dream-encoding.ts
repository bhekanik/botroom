import { createHash } from 'node:crypto';

export const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const sha = (text: string) => createHash('sha256').update(text).digest('hex');
export const parse = (value: string | null): unknown => (value === null ? null : JSON.parse(value));
