import type { OpenRouterView } from '../../../contracts/generated/api-types.generated.ts';

export type OpenRouterSettings = OpenRouterView;
export type PaidModel = NonNullable<OpenRouterView['models']>['curated'][number];
export type Rankings = NonNullable<OpenRouterView['rankings']>;

export const openRouterKey = ['settings', 'openrouter'] as const;

export function filterAll(
  models: readonly PaidModel[],
  query: string,
  includeHidden: boolean,
): PaidModel[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return models.filter(
    (model) =>
      (includeHidden || !model.hidden || model.enabled) &&
      words.every((word) =>
        `${model.name} ${model.lab ?? ''} ${model.id}`.toLowerCase().includes(word),
      ),
  );
}

export function parseLimit(value: string): { usd: number } | { problem: string } {
  const trimmed = value.trim().replace(/^\$/, '');
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed))
    return { problem: 'Enter an amount in dollars, like 20 or 12.50.' };
  const usd = Number(trimmed);
  if (usd < 0.01) return { problem: 'Set at least $0.01, or remove the limit.' };
  if (usd > 100_000) return { problem: 'Set at most $100,000.' };
  return { usd };
}
