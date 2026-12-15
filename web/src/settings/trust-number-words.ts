import type { TrustRead } from '../../../contracts/generated/api-types.generated.ts';

export type FatigueMetrics = Pick<
  TrustRead['metrics'],
  | 'window'
  | 'cardsPerMarkedReply'
  | 'approval'
  | 'falsePositives'
  | 'dwell'
  | 'repeatAsks'
  | 'notes'
>;

export const EMPTY = 'Not enough decisions yet.';
const KIND: Record<string, string> = {
  shell: 'Commands',
  connector: 'Connectors',
  command: 'Tools',
  agent: 'Coding agents',
  file: 'Files',
};
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const percent = (rate: number | null) => `${Math.round((rate ?? 0) * 100)}%`;
const seconds = (ms: number) =>
  `${ms >= 10_000 ? Math.round(ms / 1000) : Math.round(ms / 100) / 10} seconds`;

export const decidedCards = (approval: FatigueMetrics['approval']) =>
  approval.reduce((sum, row) => sum + row.allowed + row.denied, 0);

export function cardsWords(cards: FatigueMetrics['cardsPerMarkedReply']) {
  if (!cards.markedReplies) return EMPTY;
  return `${count(cards.cards, 'card')} in ${count(cards.markedReplies, 'marked reply', 'marked replies')} (${percent(cards.rate)}). Target: under ${percent(cards.target)}.`;
}

export function approvalWords(approval: FatigueMetrics['approval']) {
  if (!decidedCards(approval)) return EMPTY;
  const kinds = approval.map(
    (row) =>
      `${KIND[row.kind] ?? row.kind}: ${row.allowed} of ${count(row.allowed + row.denied, 'decided card')} allowed (${percent(row.rate)})`,
  );
  return `${kinds.join('. ')}. No target.`;
}

export function falsePositiveWords(fp: FatigueMetrics['falsePositives']) {
  if (!fp.decided) return EMPTY;
  return `${fp.count} of ${count(fp.decided, 'decided card')} reversed (${percent(fp.rate)}): ${count(fp.reversedDenials, 'denial')} allowed again within a day, ${count(fp.revokedGrants, 'grant')} revoked within 24 hours. Target: under ${percent(fp.target)}.`;
}

export function dwellWords(dwell: FatigueMetrics['dwell']) {
  if (!dwell.measured || dwell.medianMs === null) return EMPTY;
  const untimed = dwell.withoutDwell
    ? ` ${count(dwell.withoutDwell, 'card')} decided without a time.`
    : '';
  return `Median ${seconds(dwell.medianMs)} before deciding. ${dwell.underFloor} of ${count(dwell.measured, 'card')} decided in under ${seconds(dwell.floorMs)} (${percent(dwell.shareUnderFloor)}).${untimed} Target: most cards read for at least ${seconds(dwell.floorMs)}.`;
}

export function repeatWords(repeats: FatigueMetrics['repeatAsks']) {
  if (!repeats.shown) return EMPTY;
  const named = repeats.count
    ? ` ${repeats.count === 1 ? 'Card' : 'Cards'}: ${repeats.cardIds.join(', ')}.`
    : '';
  return `${repeats.count} of ${count(repeats.shown, 'card')} asked again for something a grant already covered. Target: 0.${named}`;
}
