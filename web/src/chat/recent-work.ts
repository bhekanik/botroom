import type { RecentWork } from '@/data';

export function recentWorkLabel(brief: Pick<RecentWork, 'conversations' | 'memories'>): string {
  const n = brief.conversations.length;
  if (!n)
    return `Read recent work (${brief.memories.length === 1 ? '1 note' : `${brief.memories.length} notes`})`;
  return `Read recent work (${n === 1 ? '1 conversation' : `${n} conversations`})`;
}
