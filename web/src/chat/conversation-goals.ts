import type { ConversationGoals } from '@/data';

export function goalsLabel(goals: ConversationGoals): string {
  const progress = `${goals.done} of ${goals.total} done`;
  if (goals.paused) return `Paused · ${progress}`;
  if (!goals.ended) return `Plan · ${progress}`;
  return goals.unfinished
    ? `Plan ended · ${progress} · ${goals.unfinished} not finished`
    : `Plan · ${progress}`;
}
