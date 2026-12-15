import type { Store } from '../../store/index.ts';

const STOP_REASONS = ['missing-outcome', 'stalled', 'paused'] as const;

export function stopNotice(
  store: Pick<Store, 'latestRun' | 'journalEntry'>,
  chatId: string,
  since = 0,
): { id: string; text: string } | null {
  const run = store.latestRun(chatId);
  if (!run) return null;
  for (const reason of STOP_REASONS) {
    const entry = store.journalEntry(`result-${reason}-${run.id}`);
    const text = entry?.payload.text;
    if (entry?.chatId === chatId && entry.createdAt >= since && typeof text === 'string' && text)
      return { id: entry.id, text };
  }
  return null;
}
