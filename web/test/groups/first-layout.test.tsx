import { useLayoutEffect, useState } from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useFollowNewest, useGroupPosition } from '@/groups/use-group-position';
import { parseGroupTranscript } from '../../../contracts/client/group-client.ts';
import { renderInRouter, snapshot, workspaceValue } from '../workspace/harness';

afterEach(() => vi.unstubAllGlobals());

const transcript = parseGroupTranscript({
  group: { id: 'group', name: 'Weekend', revision: 1 },
  items: [],
  status: [],
  queued: [],
  retry: [],
  stopRetry: [],
  readThrough: 0,
});

async function showGroup(card?: string) {
  const scrollTo = vi.fn();
  const scrollIntoView = vi.fn();
  const layout = vi.fn();
  function Group() {
    const [count, setCount] = useState(20);
    const position = useGroupPosition('group', transcript);
    useFollowNewest(position, count);
    useLayoutEffect(() => {
      layout(position.scroller.current?.scrollTop);
    });
    return (
      <>
        <div
          aria-label="History"
          role="region"
          tabIndex={-1}
          {...position.scrollEvents}
          ref={(node) => {
            position.scroller.current = node;
            if (!node) return;
            Object.defineProperties(node, {
              scrollHeight: { value: 1200, configurable: true },
              clientHeight: { value: 500 },
              scrollTo: { value: scrollTo },
            });
          }}
        >
          <ol>
            <li
              ref={(node) => {
                if (!node) return;
                node.scrollIntoView = scrollIntoView;
                position.sourceNodes.current.set('entry', node);
              }}
            >
              Message
            </li>
          </ol>
        </div>
        {position.showLatest && <button onClick={position.jumpToLatest}>Latest</button>}
        <button onClick={() => setCount(count + 1)}>Add</button>
      </>
    );
  }
  await renderInRouter(<Group />, workspaceValue(snapshot(), { card }), '/g/group');
  return {
    scrollTo,
    scrollIntoView,
    layout,
    history: screen.getByRole('region', { name: 'History' }),
  };
}

it.each([undefined, 'entry'])(
  'positions a loaded group during layout with target %s',
  async (card) => {
    const { layout, scrollIntoView } = await showGroup(card);
    expect(scrollIntoView).toHaveBeenCalledTimes(card ? 1 : 0);
    expect(layout).toHaveBeenNthCalledWith(1, card ? 0 : 1200);
  },
);

it('keeps a reader in place when a jump is interrupted before another message arrives', async () => {
  const { history, scrollTo } = await showGroup();
  history.scrollTop = 200;
  fireEvent.scroll(history);
  fireEvent.click(screen.getByRole('button', { name: 'Latest' }));
  expect(scrollTo).toHaveBeenCalledWith({ top: 1200, behavior: 'smooth' });
  history.scrollTop = 375;
  fireEvent.touchStart(history);
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  fireEvent(history, new Event('scrollend'));
  expect(screen.getByRole('button', { name: 'Latest' })).toBeTruthy();
  expect(history.scrollTop).toBe(375);
  expect(scrollTo).toHaveBeenLastCalledWith({ top: 375, behavior: 'instant' });
});

it.each([false, true])(
  'keeps the latest message during a panel resize unless the reader scrolls away (wheel %s)',
  async (wheel) => {
    let resize!: () => void;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly notify: () => void) {}
        observe(node: Element) {
          if (node.getAttribute('aria-label') === 'History') resize = this.notify;
        }
        disconnect() {}
        unobserve() {}
      },
    );
    const { history, scrollTo } = await showGroup();
    Object.defineProperties(history, {
      clientWidth: { value: 536, configurable: true },
      scrollHeight: { value: 1080, configurable: true },
    });
    history.scrollTop = 580;
    resize();
    Object.defineProperties(history, {
      clientWidth: { value: 360 },
      scrollHeight: { value: 1360 },
    });
    resize();
    scrollTo.mockClear();
    if (wheel) fireEvent.wheel(history, { deltaY: -280 });
    history.scrollTop = 580;
    fireEvent.scroll(history);
    await new Promise<number>(requestAnimationFrame);
    if (wheel) {
      expect(screen.getByRole('button', { name: 'Latest' })).toBeTruthy();
      expect(scrollTo).not.toHaveBeenCalled();
    } else {
      expect(screen.queryByRole('button', { name: 'Latest' })).toBeNull();
      expect(scrollTo).toHaveBeenCalledWith({ top: 1360, behavior: 'instant' });
    }
  },
);
