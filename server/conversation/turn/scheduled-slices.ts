import { SLICE_MS, type RunRow } from '../../store/index.ts';
import type { DatabaseSync } from 'node:sqlite';

const MAX_SCHEDULED_SLICES = 4;

export function nextScheduledDeadline(slices: RunRow[], chatId: string, now = Date.now()) {
  const own = slices.filter((slice) => slice.chatId === chatId);
  if (!own[0] || own[0].id !== own[0].rootRunId || own.length >= MAX_SCHEDULED_SLICES) return null;
  const deadline = Math.min(now + SLICE_MS, own[0].created + MAX_SCHEDULED_SLICES * SLICE_MS);
  return deadline > now ? deadline : null;
}

export function scheduledBudgetAllows(
  db: DatabaseSync,
  run: RunRow,
  requestId: string,
  source: string,
  endedSlice: string | null,
  recovery: boolean,
) {
  const original = db
    .prepare('SELECT id,deadline FROM runs WHERE chatId=? AND requestId=?')
    .get(run.chatId, requestId) as Pick<RunRow, 'id' | 'deadline'> | undefined;
  if (!original || run.rootRunId !== original.id) return false;
  if (recovery || run.deadline <= original.deadline) return true;
  if (source !== 'internal' || !endedSlice || !run.requestId.startsWith(`slice-${run.rootRunId}-`))
    return false;
  const prior = db
    .prepare('SELECT * FROM runs WHERE rootRunId=? AND chatId=? AND id<>? ORDER BY created,rowid')
    .all(run.rootRunId, run.chatId, run.id) as RunRow[];
  const previous = prior.at(-1);
  const deadline = nextScheduledDeadline(prior, run.chatId, run.created);
  return (
    previous?.id === endedSlice &&
    ['completed', 'expired', 'interrupted'].includes(previous.status) &&
    deadline !== null &&
    run.deadline <= deadline
  );
}
