import { QueryClient, QueryObserver } from '@tanstack/react-query';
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
