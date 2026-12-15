import { sliceTranscript, WindowError } from '../conversation/index.ts';
import { ApplicationFailure } from '../access/index.ts';

export type GroupWindowQuery = {
  mode: 'tail' | 'before' | 'after' | 'around' | 'entry';
  value: string | null;
  limit: number | null;
};

export function groupTranscriptWindow<Item extends { id: string }>(
  items: Item[],
  query: GroupWindowQuery,
) {
  try {
    const page = sliceTranscript(
      items.map((item) => ({ id: item.id, kind: 'botroom.input', item })),
      query,
    );
    return { items: page.entries.map((entry: { item: Item }) => entry.item), window: page.window };
  } catch (error) {
    if (error instanceof WindowError && error.status === 409)
      throw new ApplicationFailure('stale_cursor', error.message);
    throw error;
  }
}
