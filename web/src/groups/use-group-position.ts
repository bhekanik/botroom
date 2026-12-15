import { useCallback, useEffect, useRef, type UIEvent } from 'react';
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
  useEffect(() => {
    if (!card || !transcript || landed.current === `${groupId}:${card}`) return;
    landed.current = `${groupId}:${card}`;
    followingBottom.current = false;
    void loadGroupSource(client, groupId, card)
      .catch(() => undefined)
      .then(() =>
        requestAnimationFrame(() => {
          const target = sourceNodes.current.get(card);
          if (target) {
            target.scrollIntoView({ block: 'center' });
            target.classList.add('animate-pulse-bot');
            target.focus({ preventScroll: true });
            setTimeout(() => target.classList.remove('animate-pulse-bot'), 700);
          } else toast.show('That item was already handled.');
          void navigate({
            to: '.',
            search: (prev) => ({ ...prev, card: undefined }),
            replace: true,
          });
        }),
      );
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
  useEffect(() => {
    const el = scroller.current;
    if (el && followingBottom.current) el.scrollTop = el.scrollHeight;
  }, [count, scroller, followingBottom]);
}
