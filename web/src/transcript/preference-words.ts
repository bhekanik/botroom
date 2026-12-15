import { z } from '@/lib/zod-config';
import type { PreferenceAudit } from '@/data';

type Row = Pick<PreferenceAudit, 'setting' | 'beforeValue' | 'afterValue'>;
type Models = readonly { provider: string; id: string; name: string }[];

const AnyObject = z.looseObject({});

export function modelName(provider: string | undefined, model: string, models: Models): string {
  return models.find((m) => m.id === model && m.provider === provider)?.name ?? model;
}

function read<T extends z.ZodType>(schema: T, value: string): z.infer<T> | null | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed === null) return null;
    const result = schema.safeParse(parsed);
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

export function isStoredObject(value: string): boolean {
  return Boolean(read(AnyObject, value));
}

export function objectChangeWords(row: Row): string | null {
  const key = row.setting.split(':')[0];
  if (key !== 'face') return null;
  const before = read(AnyObject, row.beforeValue),
    after = read(AnyObject, row.afterValue);
  if (before === undefined || after === undefined) return null;
  return after ? 'Changed the face' : 'Went back to the default face';
}

const Ref = z.looseObject({ provider: z.string(), model: z.string() });
const BotsState = z.looseObject({
  bots: z.record(z.string(), Ref),
  newBots: Ref.nullable().optional(),
});

export function botsModelWords(row: Row, models: Models): string | null {
  if (row.setting.split(':')[0] !== 'bots_model') return null;
  const after = read(BotsState, row.afterValue);
  if (!after) return null;
  const count = Object.keys(after.bots).length;
  const who = [
    count ? `${count} ${count === 1 ? 'bot' : 'bots'}` : null,
    'newBots' in after ? 'new bots' : null,
  ]
    .filter(Boolean)
    .join(' and ');
  const refs = [...Object.values(after.bots), ...(after.newBots ? [after.newBots] : [])];
  const first = refs[0];
  const one =
    first && refs.every((ref) => ref.provider === first.provider && ref.model === first.model);
  const subject = `${who.charAt(0).toUpperCase()}${who.slice(1)}`;
  return one
    ? `${subject} moved to ${modelName(first.provider, first.model, models)}`
    : `${subject} went back to their earlier models`;
}
