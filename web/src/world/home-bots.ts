import type { ActivityState } from '@/faces';

export const PHONE_WORLD_MAX = 10;

const RANK: Record<ActivityState, number> = {
  'needs-you': 0,
  failed: 1,
  working: 2,
  writing: 2,
  thinking: 2,
  waiting: 3,
  done: 4,
  dreaming: 5,
  idle: 6,
  offline: 7,
};

export function visibleBots<T extends { id: string; activity: { state: ActivityState } }>(
  bots: readonly T[],
  max: number,
): { shown: T[]; hidden: number } {
  if (bots.length <= max) return { shown: [...bots], hidden: 0 };
  const chosen = new Set(
    bots
      .map((bot, index) => ({ bot, index }))
      .sort((a, b) => RANK[a.bot.activity.state] - RANK[b.bot.activity.state] || a.index - b.index)
      .slice(0, max)
      .map(({ bot }) => bot.id),
  );
  return { shown: bots.filter((bot) => chosen.has(bot.id)), hidden: bots.length - max };
}
