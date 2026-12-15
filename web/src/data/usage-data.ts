import type { Usage } from '../../../contracts/generated/client.generated.mjs';
import { formatMicros } from '@/data/model-choices';

export type { Usage };
export type Budget = Usage['budgets'][number];
export type Overall = Usage['overall'];
export type DailyRow = Usage['daily'][number];
export const ALL_SOURCES = [
  'subscription_model',
  'openrouter',
  'local_model',
  'custom_model',
  'native_agent',
  'cloud_computer',
  'worker_computer',
  'manual',
  'speech',
  'web_search',
] as const;

export const usageKey = (month: string | null) => ['usage', month ?? 'current'] as const;

export type View = 'money' | 'tokens' | 'time';
export type Source = (typeof ALL_SOURCES)[number];
export const VIEW_SOURCES: Record<View, Source[]> = {
  money: ['openrouter', 'speech', 'web_search', 'cloud_computer', 'manual'],
  tokens: ['subscription_model', 'openrouter', 'native_agent', 'local_model', 'custom_model'],
  time: ['cloud_computer', 'worker_computer'],
};
export const SOURCE_LABEL: Record<Source, string> = {
  subscription_model: 'Subscription',
  openrouter: 'OpenRouter',
  local_model: 'Local models',
  custom_model: 'Other providers',
  native_agent: 'Coding agents',
  cloud_computer: 'Cloud computers',
  worker_computer: 'Your computers',
  manual: 'Fixed costs',
  speech: 'Voice',
  web_search: 'Web search',
};
export const VIEW_LABEL: Record<View, string> = {
  money: 'Money',
  tokens: 'Tokens',
  time: 'Computer time',
};
const FIELD = { money: 'money', tokens: 'tokens', time: 'seconds' } as const;

export function dayValues(row: DailyRow, view: View): { source: Source; value: number }[] {
  const values: Partial<Record<Source, number>> = row[FIELD[view]];
  return VIEW_SOURCES[view].map((source) => ({ source, value: Math.max(0, values[source] ?? 0) }));
}
export const dayTotal = (row: DailyRow, view: View) =>
  dayValues(row, view).reduce((sum, item) => sum + item.value, 0);

export const JOB_LABEL: Record<string, string> = {
  conversation: 'Conversations',
  compaction: 'Compaction',
  naming: 'Naming chats',
  dreaming: 'Dreaming',
  attachment_reading: 'Reading attachments',
  coding_agents: 'Coding agents',
  computer_time: 'Computer time',
  voice: 'Voice (dictation and read-aloud)',
  web_search: 'Web search',
  fixed: 'Fixed costs',
};
export const jobLabel = (job: string | null | undefined) => (job && JOB_LABEL[job]) || 'Other';

export function formatTokens(tokens: number): string {
  const n = Math.max(0, Math.round(tokens));
  if (n < 1000) return n.toLocaleString('en-US');
  const [value, unit] = n >= 1e9 ? [n / 1e9, 'B'] : n >= 1e6 ? [n / 1e6, 'M'] : [n / 1e3, 'k'];
  return `${value >= 100 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, '')}${unit}`;
}
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60),
    rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}
export function formatValue(value: number, view: View): string {
  return view === 'money'
    ? formatMicros(value)
    : view === 'tokens'
      ? formatTokens(value)
      : formatDuration(value);
}
export function formatTick(value: number, view: View): string {
  if (view === 'money') {
    const usd = value / 1e6;
    return usd === 0
      ? '$0'
      : usd < 1
        ? `$${usd.toFixed(2)}`
        : `$${usd.toLocaleString('en-US', { maximumFractionDigits: 1 })}`;
  }
  return formatValue(value, view);
}

export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const step = max / 2,
    magnitude = 10 ** Math.floor(Math.log10(step));
  const nice =
    [1, 2, 2.5, 5, 10].map((f) => f * magnitude).find((candidate) => candidate >= step) ??
    10 * magnitude;
  return nice * 2;
}

export function delta(
  current: number,
  previous: number,
): { direction: 'up' | 'down' | 'same' | 'new'; label: string } | null {
  if (current <= 0 && previous <= 0) return null;
  if (previous <= 0) return { direction: 'new', label: 'New' };
  const change = Math.round(((current - previous) / previous) * 100);
  if (change === 0) return { direction: 'same', label: 'Same' };
  return { direction: change > 0 ? 'up' : 'down', label: `${Math.abs(change)}%` };
}

export function monthLabel(month: string, style: 'long' | 'short' = 'long'): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, 1)).toLocaleDateString(undefined, {
    month: 'long',
    ...(style === 'long' ? { year: 'numeric' as const } : {}),
    timeZone: 'UTC',
  });
}
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const date = new Date(Date.UTC(y!, m! - 1 + by, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}
export function comparedText(usage: Usage): string {
  const previous = monthLabel(usage.previousMonth, 'short');
  if (usage.comparedTo !== 'same_time_last_month' || !usage.today) return `vs ${previous}`;
  const day = Number(usage.today.slice(8)),
    short = previous.slice(0, 3);
  return day <= 1 ? `vs 1 ${short}` : `vs 1–${day} ${short}`;
}
export function dayLabel(day: string, weekday = true): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString(undefined, {
    ...(weekday ? { weekday: 'short' } : {}),
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}
export function runTime(at: number, timezone: string): string {
  try {
    return new Date(at).toLocaleString(undefined, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: timezone,
    });
  } catch {
    return new Date(at).toLocaleString(undefined, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}

export function runCostLine(cost: {
  amountMicros: number | null;
  tokens: number;
  local?: boolean | undefined;
}): string | null {
  const tokens = cost.tokens > 0 ? `${formatTokens(cost.tokens)} tokens` : null;
  if (cost.amountMicros !== null)
    return [formatMicros(cost.amountMicros), tokens].filter(Boolean).join(' · ');
  return tokens ? `${tokens} · ${cost.local ? 'local, free' : 'subscription'}` : null;
}

export function headline(item: { amountMicros: number; tokens: number; seconds?: number }): string {
  if (item.amountMicros > 0) return formatMicros(item.amountMicros);
  if (item.tokens > 0) return `${formatTokens(item.tokens)} tokens`;
  return formatDuration(item.seconds ?? 0);
}

export function shares<T extends { amountMicros: number; tokens: number; seconds: number }>(
  rows: readonly T[],
): { row: T; share: number }[] {
  const key: 'amountMicros' | 'tokens' | 'seconds' = rows.some((r) => r.amountMicros > 0)
    ? 'amountMicros'
    : rows.some((r) => r.tokens > 0)
      ? 'tokens'
      : 'seconds';
  const total = rows.reduce((sum, r) => sum + r[key], 0);
  return rows.map((row) => ({ row, share: total > 0 ? row[key] / total : 0 }));
}

export function unreportedNote(plans: Usage['plans']): string | null {
  const notes = plans
    .filter((plan) => plan.id !== 'chatgpt' && plan.unreported > 0)
    .map(
      (plan) =>
        `${plan.unreported} ${plan.label} ${plan.unreported === 1 ? 'session' : 'sessions'} not reported by ${plan.label}`,
    );
  return notes.length ? notes.join('; ') : null;
}

export const isEmpty = (usage: Usage) =>
  usage.totals.events === 0 && usage.totals.moneyMicros === 0;
