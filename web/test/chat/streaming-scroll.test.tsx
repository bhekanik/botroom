import { useRef } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Row } from '@/transcript';
import { useTranscriptScroll } from '@/chat/use-transcript-scroll';
import type { TranscriptHandle } from '@/chat/TranscriptList';

function Harness({ rows, scroller }: { rows: Row[]; scroller: HTMLDivElement }) {
  const scrollerRef = useRef<HTMLDivElement | null>(scroller);
  const listRef = useRef<TranscriptHandle | null>({
    has: () => false,
    bounds: () => null,
    scrollToKey: () => false,
  });
  useTranscriptScroll({
    scroller: scrollerRef,
    list: listRef,
    rows,
    chatId: 'c1',
    botId: 'b1',
    loadingChat: false,
    anchor: null,
    anchorPending: false,
    sending: null,
    card: undefined,
    at: undefined,
  });
  return null;
}

describe('streaming scroll smoothness', () => {
  it('never restarts smooth-scroll animations across rapid streaming chunks', () => {
    const calls: { top?: number; behavior?: ScrollBehavior }[] = [];
    const el = document.createElement('div');
    let height = 600;
    Object.defineProperty(el, 'scrollHeight', { get: () => height, configurable: true });
    Object.defineProperty(el, 'clientHeight', { get: () => 400, configurable: true });
    el.scrollTop = 200;
    el.scrollTo = vi.fn((arg: ScrollToOptions | number) => {
      if (typeof arg === 'object') {
        calls.push({ top: arg.top, behavior: arg.behavior });
        if (typeof arg.top === 'number') el.scrollTop = arg.top - 400;
      }
    }) as unknown as typeof el.scrollTo;

    const baseRows: Row[] = [
      {
        kind: 'bot',
        key: 'm1',
        text: 'Hello',
        date: null,
        receivedId: null,
        runStart: true,
      },
    ];
    const { rerender } = render(<Harness rows={baseRows} scroller={el} />);

    for (let i = 1; i <= 20; i++) {
      height += 24;
      const streamingRows: Row[] = [
        ...baseRows,
        { kind: 'live', key: 'live', text: 'Streaming chunk '.repeat(i) },
      ];
      rerender(<Harness rows={streamingRows} scroller={el} />);
    }

    height += 24;
    rerender(
      <Harness
        rows={[
          ...baseRows,
          {
            kind: 'bot',
            key: 'm2',
            text: 'Streaming chunk '.repeat(20),
            date: null,
            receivedId: 2,
            runStart: true,
          },
        ]}
        scroller={el}
      />,
    );

    const smoothCalls = calls.filter((c) => c.behavior === 'smooth');
    expect(calls.length).toBeGreaterThanOrEqual(20);
    expect(smoothCalls.length).toBe(0);
  });
});
