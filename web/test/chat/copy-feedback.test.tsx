import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useCopyFeedback } from '@/chat/use-copy-feedback';

afterEach(() => {
  vi.useRealTimers();
});

test('copy confirmation lasts from the last successful copy and a failure clears it', async () => {
  vi.useFakeTimers();
  const copy = vi.fn().mockResolvedValue(true);
  const { result, unmount } = renderHook(() => useCopyFeedback('text', copy));

  await act(async () => result.current.onCopy());
  expect(result.current.copied).toBe(true);
  await act(() => vi.advanceTimersByTime(1000));
  await act(async () => result.current.onCopy());
  await act(() => vi.advanceTimersByTime(700));
  expect(result.current.copied).toBe(true);
  await act(() => vi.advanceTimersByTime(800));
  expect(result.current.copied).toBe(false);

  await act(async () => result.current.onCopy());
  copy.mockResolvedValueOnce(false);
  await act(async () => result.current.onCopy());
  expect(result.current.copied).toBe(false);

  await act(async () => result.current.onCopy());
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test('a late result cannot replace a more recent copy or confirm a different message', async () => {
  let resolveFirst!: (ok: boolean) => void;
  const first = new Promise<boolean>((resolve) => {
    resolveFirst = resolve;
  });
  const copy = vi.fn().mockReturnValueOnce(first).mockResolvedValue(true);
  const { result, rerender } = renderHook((text) => useCopyFeedback(text, copy), {
    initialProps: 'Message',
  });
  const pending = result.current.onCopy();
  await act(async () => result.current.onCopy());
  await act(async () => {
    resolveFirst(false);
    await pending;
  });
  expect(result.current.copied).toBe(true);
  rerender('Another message');
  expect(result.current.copied).toBe(false);
  rerender('Message');
  expect(result.current.copied).toBe(false);
});
