import { postV1, readJson, unexplained, v1Failure, worthRetrying } from '@/data/api';
import { statusReason } from '@/data/recovery';
import { ApiError, sendFate } from '@/data';

const failure = (status: number, code: string, message: string) =>
  v1Failure(status, { error: { code, message } });

test('a server fault reads as plain words and keeps the raw text for the copied details', () => {
  const error = failure(500, 'internal', 'Internal error: cannot read properties of undefined');
  expect(error.message).toBe('Something went wrong on the Botroom server. Try again.');
  expect(error.detail).toBe('Internal error: cannot read properties of undefined');
  expect(unexplained(error)).toBe(true);
});

test('a server that says why it cannot help keeps its own words', () => {
  const error = failure(503, 'unavailable', 'Search is off on this server.');
  expect(error.message).toBe('Search is off on this server.');
  expect(unexplained(error)).toBe(false);
});

test('too many requests asks the person to wait', () => {
  expect(failure(429, 'rate_limited', 'Too many requests.').message).toBe(
    'Botroom is getting too many requests. Wait a moment, then try again.',
  );
});

test('an answer that is not JSON never shows a status code', async () => {
  const page = new Response('<h1>Bad gateway</h1>', { status: 502 });
  const error = await readJson(page).catch((reason: unknown) => reason);
  expect(error).toMatchObject({
    message: 'Something went wrong on the Botroom server. Try again.',
    detail: 'HTTP 502, unreadable body',
  });
});

test('only a passing fault is read again, and only once', () => {
  const fault = failure(500, 'internal', 'x');
  const lost = new ApiError('Can’t reach Botroom.', { network: true });
  const refused = failure(404, 'not_found', 'Chat not found.');
  expect([fault, lost, refused].map((error) => worthRetrying(0, error))).toEqual([
    true,
    true,
    false,
  ]);
  expect(worthRetrying(1, fault)).toBe(false);
});

test('an old page says it may be out of date', () => {
  expect(statusReason(failure(500, 'internal', 'x'))).toBe(
    'Botroom couldn’t load the latest. This may be out of date.',
  );
});

test('a check on a lost send that never gets an answer ends by itself, so it can be asked again', async () => {
  const limit = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
  vi.stubGlobal(
    'fetch',
    (_path: string, { signal }: { signal: AbortSignal }) =>
      new Promise((_answer, refuse) => {
        signal.addEventListener('abort', () => refuse(signal.reason));
      }),
  );
  try {
    const fate = sendFate('1b4e28ba-2fa1-41d2-883f-0016d3cca427');
    limit.abort(new DOMException('Timed out', 'TimeoutError'));
    await expect(fate).resolves.toBe('unknown');
    expect(timeout).toHaveBeenCalledWith(15_000);
  } finally {
    timeout.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('a timed out write has an unknown outcome and is not retried', async () => {
  const timeout = new AbortController();
  const clock = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
  const request = vi.spyOn(globalThis, 'fetch').mockImplementation(
    (_path, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      }),
  );
  try {
    const pending = postV1('/api/v1/test', {});
    timeout.abort();
    await expect(pending).rejects.toMatchObject({ network: true, outcome: 'unknown' });
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
    request.mockRestore();
  }
});
