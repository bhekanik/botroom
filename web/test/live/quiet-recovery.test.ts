import { InfiniteQueryObserver, QueryClient, QueryObserver } from '@tanstack/react-query';
import { ApiError } from '@/data';
import { recoverQuietly } from '@/live/quiet-recovery';

const fault = () => new ApiError('Something went wrong.', { status: 500, code: 'internal' });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function watched(read: () => Promise<string>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const stop = recoverQuietly(client);
  const observer = new QueryObserver(client, { queryKey: ['skills'], queryFn: read });
  const seen: string[] = [];
  const leave = observer.subscribe((result) => seen.push(`${result.status}/${result.fetchStatus}`));
  return { client, stop, observer, leave, seen };
}

test('a page that failed to load fills itself in, and the error stays put until it does', async () => {
  let down = true;
  const read = vi.fn(async () => {
    if (down) throw fault();
    return 'ready';
  });
  const { observer, seen, stop, leave } = watched(read);
  await vi.advanceTimersByTimeAsync(0);
  expect(observer.getCurrentResult().status).toBe('error');
  seen.length = 0;

  await vi.advanceTimersByTimeAsync(8_000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(seen).toEqual([]);

  down = false;
  await vi.advanceTimersByTimeAsync(16_000);
  expect(read).toHaveBeenCalledTimes(3);
  expect(observer.getCurrentResult().data).toBe('ready');

  await vi.advanceTimersByTimeAsync(120_000);
  expect(read).toHaveBeenCalledTimes(3);
  leave();
  stop();
});

test('a refusal and a page nobody is looking at are left alone', async () => {
  const refused = vi.fn(async () => {
    throw new ApiError('Not found.', { status: 404, code: 'not_found' });
  });
  const first = watched(refused);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(refused).toHaveBeenCalledTimes(1);
  first.leave();
  first.stop();

  const broken = vi.fn(async () => {
    throw fault();
  });
  const second = watched(broken);
  await vi.advanceTimersByTimeAsync(0);
  second.leave();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(broken).toHaveBeenCalledTimes(1);
  second.stop();
});

type Page = { cases: number[]; next: number | null };

function watchedPages(read: (page: number) => Promise<Page>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const stop = recoverQuietly(client);
  const observer = new InfiniteQueryObserver(client, {
    queryKey: ['doctor'],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => read(pageParam),
    getNextPageParam: (last: Page) => last.next,
  });
  const leave = observer.subscribe(() => {});
  return { observer, leave, stop };
}

const pageAt = (page: number): Page => ({ cases: [page], next: page < 2 ? page + 1 : null });

test('a list in pages that failed to load recovers as pages, and the error stays put until it does', async () => {
  let down = true;
  const asked: number[] = [];
  const { observer, leave, stop } = watchedPages(async (page) => {
    asked.push(page);
    if (down) throw fault();
    return pageAt(page);
  });
  await vi.advanceTimersByTimeAsync(8_000);
  expect(observer.getCurrentResult().status).toBe('error');
  expect(observer.getCurrentResult().data).toBeUndefined();

  down = false;
  await vi.advanceTimersByTimeAsync(16_000);
  expect(observer.getCurrentResult().status).toBe('success');
  expect(observer.getCurrentResult().data).toEqual({ pages: [pageAt(0)], pageParams: [0] });
  expect(observer.getCurrentResult().hasNextPage).toBe(true);
  expect(asked).toEqual([0, 0, 0]);
  leave();
  stop();
});

test('a list that already has pages keeps all of them through a failed refresh and its recovery', async () => {
  let down = false;
  let version = 0;
  const { observer, leave, stop } = watchedPages(async (page) => {
    if (down) throw fault();
    return { ...pageAt(page), cases: [page + version] };
  });
  await vi.advanceTimersByTimeAsync(0);
  await observer.fetchNextPage();
  const before = observer.getCurrentResult().data;
  expect(before?.pageParams).toEqual([0, 1]);

  down = true;
  await observer.refetch();
  expect(observer.getCurrentResult().status).toBe('error');
  await vi.advanceTimersByTimeAsync(8_000);
  expect(observer.getCurrentResult().status).toBe('error');
  expect(observer.getCurrentResult().data).toEqual(before);

  down = false;
  version = 10;
  await vi.advanceTimersByTimeAsync(16_000);
  expect(observer.getCurrentResult().status).toBe('success');
  expect(observer.getCurrentResult().data).toEqual({
    pages: [
      { cases: [10], next: 1 },
      { cases: [11], next: 2 },
    ],
    pageParams: [0, 1],
  });
  leave();
  stop();
});
