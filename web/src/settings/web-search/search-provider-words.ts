import { formatMicros } from '@/data';
import type { Tone } from '@/forms';
import type { WebSearchSettings } from '@/web-search';

export const onHouseholdKey = (data: WebSearchSettings) =>
  !!data.usingHouseholdKey && !data.connected;

export function searchProviderStatus(data: WebSearchSettings): { tone: Tone; words: string } {
  if (onHouseholdKey(data))
    return {
      tone: 'online',
      words: 'Searching on the household’s shared key until you add your own.',
    };
  if (!data.connected)
    return { tone: 'off', words: 'Not set up. Bots can’t search the web until you add a key.' };
  if (data.readable === false)
    return {
      tone: 'attention',
      words: 'Your saved key can’t be read. Remove it and add it again.',
    };
  return {
    tone: 'online',
    words: `Key ending ${data.last4 ?? '····'}. Only your requests use it.`,
  };
}

export function searchSpend(budget: WebSearchSettings['budget']) {
  return budget.capMicros !== null
    ? `${formatMicros(budget.spentMicros)} of ${formatMicros(budget.capMicros)} this month`
    : `${formatMicros(budget.spentMicros)} this month, no limit`;
}
