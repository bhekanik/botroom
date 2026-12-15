import type { Group } from '@/data';

const toKey = (groupId: string) => `botroom.group.to.${groupId}`;

export function readTo(group: Group): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(toKey(group.id)) ?? 'null');
    if (Array.isArray(raw)) {
      const members = new Set(group.bots);
      return raw.filter((id): id is string => typeof id === 'string' && members.has(id));
    }
  } catch {}
  return group.bots.length === 1 ? [group.bots[0]!] : [];
}

export function saveTo(groupId: string, to: string[]) {
  try {
    localStorage.setItem(toKey(groupId), JSON.stringify(to));
  } catch {}
}
