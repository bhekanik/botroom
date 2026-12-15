import type { Model } from './schema';

export const PAY_PER_USE = 'Pay per use';

export const isSubscription = (m: {
  payPerUse: boolean;
  provider: string;
  custom?: boolean | undefined;
}) => !m.payPerUse && !m.custom && m.provider !== 'openrouter';

const LABS: Record<string, string> = {
  anthropic: 'Anthropic',
  google: 'Google',
  openai: 'OpenAI',
  'x-ai': 'xAI',
  meta: 'Meta',
  mistralai: 'Mistral',
  deepseek: 'DeepSeek',
};

function labOf(modelId: string, models: readonly Model[]): string {
  const known = models.find((m) => m.provider === 'openrouter' && m.id === modelId)?.lab;
  if (known) return known;
  const prefix = modelId.split('/')[0] ?? '';
  return Object.hasOwn(LABS, prefix) ? LABS[prefix]! : prefix || 'the model’s provider';
}

export function dataNote(modelId: string, models: readonly Model[]): string {
  return `Your messages to this bot are sent to OpenRouter and ${labOf(modelId, models)}.`;
}

export function formatMicros(micros: number | null | undefined): string {
  const amount = Math.max(0, micros ?? 0),
    value = amount / 1_000_000;
  if (value === 0) return '$0.00';
  if (value < 0.01) return `$${(Math.round(amount / 100) / 10_000).toFixed(4)}`;
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatPrice(
  price: { input: number | null; output: number | null } | null | undefined,
  { short = false } = {},
): string | null {
  if (!price || price.input === null || price.output === null) return null;
  const money = (n: number) =>
    `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}`;
  return short
    ? `${money(price.input)} / ${money(price.output)} per 1M`
    : `${money(price.input)} in · ${money(price.output)} out per 1M tokens`;
}

function formatRate(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value) || value < 0) return null;
  if (value === 0) return 'Free';
  if (value >= 1000) return `$${Math.round(value).toLocaleString('en-US')}`;
  if (value >= 1)
    return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const digits = Math.min(8, 2 - Math.floor(Math.log10(value)));
  let out = value.toFixed(digits);
  if (Number(out) === 0) return '<$0.00000001';
  while (out.endsWith('0') && out.length - out.indexOf('.') - 1 > 2) out = out.slice(0, -1);
  return `$${out}`;
}

export function formatContext(tokens: number | null | undefined): string | null {
  if (tokens == null || !Number.isFinite(tokens) || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M context`;
  if (tokens >= 1024 && (tokens & (tokens - 1)) === 0) return `${tokens / 1024}k context`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k context`;
  return `${Math.round(tokens)} tokens context`;
}

export type PriceInfo =
  | { kind: 'included' }
  | { kind: 'paid'; input: string; output: string; cacheRead: string | null }
  | { kind: 'unknown' };

export function priceInfo(model: {
  payPerUse: boolean;
  price: {
    input: number | null;
    output: number | null;
    cacheRead?: number | null | undefined;
  } | null;
}): PriceInfo {
  if (!model.payPerUse) return { kind: 'included' };
  const input = formatRate(model.price?.input),
    output = formatRate(model.price?.output);
  if (!input || !output) return { kind: 'unknown' };
  return { kind: 'paid', input, output, cacheRead: formatRate(model.price?.cacheRead) };
}

export function priceSentence(info: PriceInfo): string {
  switch (info.kind) {
    case 'included':
      return 'Included in your plan';
    case 'unknown':
      return 'Price unknown';
    case 'paid':
      return `${info.input} in · ${info.output} out per 1M tokens${info.cacheRead ? ` · ${info.cacheRead} cached input` : ''}`;
  }
}

export function blendedPrice(model: {
  payPerUse: boolean;
  price: { input: number | null; output: number | null } | null;
}): number {
  if (!model.payPerUse) return 0;
  const { input, output } = model.price ?? {};
  return input != null && output != null ? input + output : Number.POSITIVE_INFINITY;
}

export function evidenceText(model: {
  intelligence?: number | null;
  tokensPerSecond?: number | null;
}): string | null {
  const parts = [
    model.intelligence != null ? `Intelligence ${Math.round(model.intelligence)}` : null,
    model.tokensPerSecond != null ? `${Math.round(model.tokensPerSecond)} tok/s` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
