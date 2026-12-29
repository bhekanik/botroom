import { pulseTarget, useLatestScroll } from '@/chat';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { errorMessage, loadGroupSource, type Transcript } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import type { MessageTarget } from '../../../contracts/generated/api-types.generated.ts';

export function useGroupPosition(groupId: string, transcript: Transcript | undefined) {
  const { card } = useWorkspace();
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const scroller = useRef<HTMLDivElement>(null);
  const sourceNodes = useRef(new Map<string, HTMLLIElement>());
  const {
    nearBottom: followingBottom,
    following,
    showLatest,
    setShowLatest,
    jumpToLatest,
    trackScroll,
    finishScroll,
    interrupt,
  } = useLatestScroll(scroller, groupId, 80);
  const reveal = useCallback(
    (target: MessageTarget) => {
      followingBottom.current = false;
      const loaded = sourceNodes.current.get(target.entryId);
      if (loaded) {
        loaded.scrollIntoView({ block: 'center', behavior: 'instant' });
        return;
      }
      void loadGroupSource(client, groupId, target.entryId)
        .then(() => {
          requestAnimationFrame(() =>
            sourceNodes.current
              .get(target.entryId)
              ?.scrollIntoView({ block: 'center', behavior: 'instant' }),
          );
        })
        .catch((error) => toast.show(errorMessage(error)));
    },
    [client, groupId, toast, followingBottom],
  );
  const landed = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!card) {
      landed.current = null;
      return;
    }
    if (!transcript || landed.current === `${groupId}:${card}`) return;
    landed.current = `${groupId}:${card}`;
    followingBottom.current = false;
    const land = () => {
      const target = sourceNodes.current.get(card);
      if (target) {
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
        pulseTarget(target);
        target.focus({ preventScroll: true });
      } else toast.show('That item was already handled.');
      void navigate({
        to: '.',
        search: (prev) => ({ ...prev, card: undefined }),
        replace: true,
      });
    };
    if (sourceNodes.current.has(card)) land();
    else
      void loadGroupSource(client, groupId, card)
        .catch(() => undefined)
        .then(() => requestAnimationFrame(land));
  }, [card, transcript, groupId, client, navigate, toast, followingBottom]);
  const follow = () => {
    following.current = false;
    followingBottom.current = true;
    setShowLatest(false);
  };
  const scrollEvents = {
    onScroll: trackScroll,
    onScrollEnd: finishScroll,
    onWheel: interrupt,
    onTouchStart: interrupt,
    onPointerDown: interrupt,
    onKeyDown: interrupt,
  };
  return {
    scroller,
    sourceNodes,
    followingBottom,
    following,
    reveal,
    scrollEvents,
    showLatest,
    jumpToLatest,
    follow,
  };
}

export function useFollowNewest(
  { scroller, followingBottom, following }: ReturnType<typeof useGroupPosition>,
  count: number,
) {
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && followingBottom.current && !following.current) el.scrollTop = el.scrollHeight;
  }, [count, scroller, followingBottom, following]);
}
