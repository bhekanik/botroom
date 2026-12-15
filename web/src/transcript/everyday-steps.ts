import { z } from '@/lib/zod-config';

const Calculation = z.looseObject({
  expression: z.string(),
  result: z.string(),
  approximate: z.boolean().optional().catch(undefined),
});

const Conversion = z.looseObject({
  amount: z.number(),
  from: z.string(),
  to: z.string(),
  converted: z.string(),
  date: z.string(),
});
const SavedNote = z.looseObject({ id: z.string(), title: z.string(), revision: z.number() });
const Forecast = z.looseObject({ summary: z.string() });

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function shortDay(value: string): string {
  const m = DAY.exec(value);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${Number(m[3])} ${month}` : value;
}
const money = (value: number | string) =>
  Number(value).toLocaleString(undefined, { maximumFractionDigits: 8 });

function parse(output: string): unknown {
  try {
    return JSON.parse(output);
  } catch {
    return null;
  }
}

export function savedNote(name: string, output: string): { id: string; title: string } | null {
  if (name !== 'remember') return null;
  const found = SavedNote.safeParse(parse(output));
  return found.success ? { id: found.data.id, title: found.data.title } : null;
}

export function everydayNote(name: string, output: string): string | null {
  const value = parse(output);
  if (name === 'calculate') {
    const found = Calculation.safeParse(value);
    return found.success
      ? `${found.data.expression} ${found.data.approximate ? '≈' : '='} ${found.data.result}`
      : null;
  }
  if (name === 'convert_currency') {
    const found = Conversion.safeParse(value);
    if (!found.success) return null;
    const { amount, from, to, converted, date } = found.data;
    return `Converted ${money(amount)} ${from} → ${money(converted)} ${to} (ECB, ${shortDay(date)})`;
  }
  if (name === 'weather') {
    const found = Forecast.safeParse(value);
    return found.success ? found.data.summary : null;
  }
  return null;
}
