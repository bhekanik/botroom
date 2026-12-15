import { dateInfo } from '@/data';
import { KIND_LABEL } from './kinds';
import { matchedSentence } from './match';
import type { SearchResult } from './search-api';

export const resultDate = (iso: string, zone: string) =>
  dateInfo(Date.parse(iso), zone)?.label ?? '';

export function resultLabel(
  result: SearchResult,
  terms: readonly string[],
  zone: string,
  showBot = true,
): string {
  const head = [
    KIND_LABEL[result.kind],
    showBot ? result.botName : null,
    resultDate(result.date, zone),
  ]
    .filter(Boolean)
    .join(', ');
  return `${head}: ${matchedSentence(result.snippet, terms)}`;
}
