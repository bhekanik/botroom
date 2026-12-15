import type { Group } from '@/data';

export type ClosingWords = { text: string; remedy: 'restore' | 'keep' };

function closesIn(at: number, now = Date.now()): string {
  const days = Math.max(0, Math.ceil((at - now) / 86_400_000));
  return days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
}

function comingClose(closing: NonNullable<Group['closing']>, soleBot: string | undefined) {
  const when = closesIn(closing.at ?? Date.now());
  if (closing.reason !== 'resolved') return `This group has been quiet. It will be tidied ${when}.`;
  return `${soleBot ? `${soleBot}’s` : 'The'} work here looks done. This group will be tidied ${when}.`;
}

export function closingWords(
  group: Group,
  soleBot: string | undefined,
  dismissed: boolean,
): ClosingWords | null {
  if (group.archived)
    return {
      text: 'This group was tidied. What mattered is in its bots’ memory.',
      remedy: 'restore',
    };
  if (dismissed) return null;
  if (group.closeError) return { text: group.closeError, remedy: 'keep' };
  if (group.closing) return { text: comingClose(group.closing, soleBot), remedy: 'keep' };
  return null;
}
