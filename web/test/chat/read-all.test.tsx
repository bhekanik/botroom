import type { ReactNode } from 'react';
import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useReadAll } from '@/chat/use-read-all';
import { ToastProvider } from '@/components';
import { leaveReceipt, readThrough, type WorkspaceState } from '@/data';

vi.mock('@/data', async (original) => ({
  ...(await original<typeof import('@/data')>()),
  readThrough: vi.fn(),
  leaveReceipt: vi.fn(),
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <ToastProvider>{children}</ToastProvider>
);

function open(unread: { id: number; kind: string }[]) {
  const refresh = vi.fn(async () => undefined);
  const state = {
    attention: { unread: unread.map((event) => ({ ...event, chatId: 'c1', messageKey: '' })) },
  } as unknown as WorkspaceState;
  const input = { state, chatId: 'c1', context: 'session', refresh } as unknown as Parameters<
    typeof useReadAll
  >[0];
  return { refresh, view: renderHook(() => useReadAll(input), { wrapper }) };
}

describe('marking a conversation read from the earlier-unread pill', () => {
  beforeEach(() => {
    vi.mocked(readThrough).mockReset().mockResolvedValue({ saved: true, marked: 1 });
    vi.mocked(leaveReceipt).mockReset().mockResolvedValue({ saved: true });
  });

  it('reads this conversation up to the newest unread message it showed', async () => {
    const { refresh, view } = open([
      { id: 4, kind: 'reply' },
      { id: 90, kind: 'reply' },
    ]);
    act(() => view.result.current());
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(readThrough).toHaveBeenCalledExactlyOnceWith({
      through: 90,
      context: 'session',
      chatId: 'c1',
    });
    expect(leaveReceipt).not.toHaveBeenCalled();
  });

  it('also reads the failures the pill counted, in batches the server accepts', async () => {
    const failures = Array.from({ length: 101 }, (_, i) => i + 1);
    const { refresh, view } = open([
      ...failures.map((id) => ({ id, kind: 'failure' })),
      { id: 200, kind: 'reply' },
    ]);
    act(() => view.result.current());
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(vi.mocked(leaveReceipt).mock.calls.map(([input]) => input.eventIds)).toEqual([
      failures.slice(0, 100),
      [101],
    ]);
  });

  it('says so when it fails, and Try again sends the same request', async () => {
    vi.mocked(readThrough).mockRejectedValueOnce(new Error('offline'));
    const { refresh, view } = open([{ id: 7, kind: 'reply' }]);
    act(() => view.result.current());
    await screen.findByText('Couldn’t mark them as read.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    expect(vi.mocked(readThrough).mock.calls.map(([input]) => input.through)).toEqual([7, 7]);
  });

  it('sends nothing when nothing is unread', () => {
    const { view } = open([]);
    act(() => view.result.current());
    expect(readThrough).not.toHaveBeenCalled();
  });
});
