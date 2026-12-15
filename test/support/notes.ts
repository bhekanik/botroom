import type { Knowledge } from '../../server/memory/index.ts';

export function savedNotes(
  { knowledge }: { knowledge: Pick<Knowledge, 'records'> },
  botId: string,
): { key: string; value: string }[] {
  return knowledge
    .records()
    .filter((note) => note.botId === botId && note.status === 'active')
    .map((note) => ({ key: note.title, value: note.body }));
}
