import { pulseTarget } from '@/chat';
import { useCallback, useLayoutEffect, useRef, type UIEvent } from 'react';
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
  const followingBottom = useRef(true);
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
    [client, groupId, toast],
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
  }, [card, transcript, groupId, client, navigate, toast]);
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const node = event.currentTarget;
    followingBottom.current = node.scrollHeight - node.clientHeight - node.scrollTop < 80;
  };
  const follow = () => {
    followingBottom.current = true;
  };
  return { scroller, sourceNodes, followingBottom, reveal, onScroll, follow };
}

export function useFollowNewest(
  { scroller, followingBottom }: ReturnType<typeof useGroupPosition>,
  count: number,
) {
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && followingBottom.current) el.scrollTop = el.scrollHeight;
  }, [count, scroller, followingBottom]);
}
