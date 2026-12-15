import { type OpenRouterSettings } from '@/data';

export const updated = (fetched: number | null) =>
  fetched
    ? new Date(fetched).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    : null;

export function rankingHelp(data: OpenRouterSettings): string {
  const rankings = data.rankings;
  if (data.models?.ranking === 'measured') {
    const day = updated(rankings?.fetched ?? null);
    return `Strongest: the five highest Intelligence Index scores. Fast: the quickest measured models scoring at least the median.${day ? ` Updated ${day}.` : ''}`;
  }
  if (rankings?.mode === 'curated')
    return 'The newest of each curated family: Claude, Gemini, GPT and Grok.';
  return 'The newest of each curated family until measured data is available.';
}
