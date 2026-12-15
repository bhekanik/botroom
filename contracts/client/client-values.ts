import { z } from '../schemas/schema.ts';

const normalizedOutputs = new WeakMap<z.ZodType, z.ZodType>();
const outputDescriptions: Array<{ output: z.ZodType; schema: z.ZodType; described: boolean }> = [];

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '';
  }
}
function textValue(v: unknown): string {
  return typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'boolean'
      ? String(v)
      : v == null
        ? ''
        : safeJson(v);
}
function coerced<T extends z.ZodType>(
  read: (value: unknown, ctx: z.core.$RefinementCtx) => z.output<T>,
  output: T,
) {
  const schema = z.transform(read);
  schema._zod.toJSONSchema = () => {
    const { $schema: _, ...json } = z.toJSONSchema(output);
    return json;
  };
  return schema;
}
export const text = coerced(textValue, z.string());
export const optText = coerced(
  (v): string | null => (v == null ? null : textValue(v)),
  z.string().nullable(),
);
export const num = coerced((v): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}, z.number().nullable());
export const int = coerced((v): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
}, z.number());
export const bool = coerced((v): boolean => v === true || v === 1 || v === 'true', z.boolean());
export const strings = coerced(
  (v): string[] => (Array.isArray(v) ? v.map(textValue) : []),
  z.array(z.string()),
);

type Reader<T> = {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
};
function readList<T>(schema: Reader<T>) {
  return (value: unknown): T[] => {
    if (!Array.isArray(value)) return [];
    const out: T[] = [];
    for (const item of value) {
      const parsed = schema.safeParse(item);
      if (parsed.success) out.push(parsed.data);
    }
    return out;
  };
}
function readMaybe<T>(schema: Reader<T>) {
  return (value: unknown): T | null => {
    if (value == null) return null;
    const parsed = schema.safeParse(value);
    return parsed.success ? parsed.data : null;
  };
}
export function list<T>(schema: Reader<T>) {
  return z.transform(readList(schema));
}
export function maybe<T>(schema: Reader<T>) {
  return z.transform(readMaybe(schema));
}
const recordOutput = normalizedOutput(z.record(z.string(), z.unknown()));
export const record = coerced(
  (v): Record<string, unknown> =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v)) : {},
  recordOutput,
);
export const id = coerced((v, ctx): string => {
  if (typeof v === 'string' && v) return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  ctx.addIssue({ code: 'custom', message: 'missing id' });
  return z.NEVER;
}, z.string());

export function outputList<T extends z.ZodType>(schema: T) {
  return coerced(readList(schema), z.array(normalizedOutput(schema)));
}
export function outputMaybe<T extends z.ZodType>(schema: T) {
  return coerced(readMaybe(schema), normalizedOutput(schema).nullable());
}

function normalizedOutput<T extends z.ZodType>(schema: T): z.ZodType<z.output<T>, z.output<T>> {
  let output = normalizedOutputs.get(schema);
  if (!output) {
    output = z.unknown();
    normalizedOutputs.set(schema, output);
    outputDescriptions.push({ output, schema, described: false });
  }
  return output as z.ZodType<z.output<T>, z.output<T>>;
}

export function describeNormalizedOutputs() {
  for (const entry of outputDescriptions) {
    if (entry.described) continue;
    const metadata = z.toJSONSchema(entry.schema, {
      io: 'output',
      reused: 'inline',
      cycles: 'throw',
    });
    delete metadata.$schema;
    z.globalRegistry.add(entry.output, metadata);
    entry.described = true;
  }
}
