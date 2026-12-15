import { QueryClient } from '@tanstack/react-query';
import { groupKey, loadEarlierGroup, type Transcript } from '@/data/groups';

const page = (start: number, end: number, words: string, total = 525) =>
  ({
    group: { id: 'g1', name: 'Weekend', revision: 1 },
    items: Array.from({ length: end - start }, (_, i) => ({
      kind: 'person' as const,
      id: `m${start + i}`,
      body: `${words} ${start + i}`,
    })),
    readThrough: 0,
    window: {
      start,
      total,
      firstId: start === end ? null : `m${start}`,
      lastId: start === end ? null : `m${end - 1}`,
      hasEarlier: start > 0,
      hasLater: end < total,
    },
  }) as unknown as Transcript;

afterEach(() => vi.unstubAllGlobals());

test('a held earlier page never reaches a group cache that was replaced while it was read', async () => {
  const releases: ((page: Transcript) => void)[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          releases.push((data) => resolve(new Response(JSON.stringify({ data }))));
        }),
    ),
  );
  const client = new QueryClient();
  client.setQueryData(groupKey('g1'), page(425, 525, 'Old'));
  const stale = loadEarlierGroup(client, 'g1');
  await vi.waitFor(() => expect(releases).toHaveLength(1));
  client.removeQueries({ queryKey: groupKey('g1') });
  const replacement = page(425, 525, 'New');
  client.setQueryData(groupKey('g1'), replacement);
  releases[0]!(page(325, 425, 'Old'));
  await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
  expect(client.getQueryData(groupKey('g1'))).toEqual(replacement);

  const current = loadEarlierGroup(client, 'g1');
  await vi.waitFor(() => expect(releases).toHaveLength(2));
  releases[1]!(page(325, 425, 'New'));
  await current;
  const shown = client.getQueryData<Transcript>(groupKey('g1'))!;
  expect(shown.items).toHaveLength(200);
  expect(shown.items.every((item) => String(item.body).startsWith('New '))).toBe(true);
});
