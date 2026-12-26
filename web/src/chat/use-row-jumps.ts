import { useCallback, type RefObject } from 'react';
import type { Row } from '@/transcript';
import type { TranscriptHandle } from './TranscriptList';

const JUMP_FRAMES = 30;

export function useRowJumps({
  history,
  list,
  scroller,
}: {
  history: Row[];
  list: RefObject<TranscriptHandle | null>;
  scroller: RefObject<HTMLDivElement | null>;
}) {
  const showNewer = useCallback(
    (key: string) => {
      let frames = 0;
      const attempt = () => {
        list.current?.scrollToKey(key, 'center');
        if (
          scroller.current?.querySelector(`[data-row-key="${CSS.escape(key)}"]`) ||
          ++frames >= JUMP_FRAMES
        )
          return;
        requestAnimationFrame(attempt);
      };
      attempt();
    },
    [list, scroller],
  );
  const failure =
    history.findLast((row) => (row.kind === 'failure' || row.kind === 'stopped') && row.latest)
      ?.key ?? null;
  const showFailure = useCallback(() => {
    const key = failure;
    if (!key) return;
    let frames = 0;
    const attempt = () => {
      list.current?.scrollToKey(key, 'center');
      const target = scroller.current?.querySelector<HTMLElement>(
        `[data-row-key="${CSS.escape(key)}"] [data-failure-action]:not([disabled])`,
      );
      if (target) {
        target.focus({ preventScroll: false });
        return;
      }
      if (++frames < JUMP_FRAMES) requestAnimationFrame(attempt);
    };
    attempt();
  }, [failure, list, scroller]);
  return { showNewer, showFailure, failure };
}
