import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { loadAround, type Row } from '@/transcript';
import { messageTargetKey } from './message-interactions-api';
import type { MessageTarget } from '../../../contracts/generated/api-types.generated.ts';
import type { TranscriptHandle } from './TranscriptList';
import { useToast } from '@/components';

export function useMessageReveal({
  chatId,
  rows,
  list,
  scroller,
  begin,
}: {
  chatId: string | null;
  rows: readonly Row[];
  list: RefObject<TranscriptHandle | null>;
  scroller: RefObject<HTMLDivElement | null>;
  begin: () => void;
}) {
  const client = useQueryClient(),
    toast = useToast();
  const current = useRef({ rows, chatId });
  useLayoutEffect(() => {
    current.current = { rows, chatId };
  }, [rows, chatId]);
  const frame = useRef(0),
    visit = useRef(0);
  useEffect(
    () => () => {
      visit.current++;
      cancelAnimationFrame(frame.current);
    },
    [chatId],
  );
  return useCallback(
    (target: MessageTarget) => {
      if (!chatId) return;
      const attemptId = ++visit.current;
      cancelAnimationFrame(frame.current);
      begin();
      const find = () =>
        current.current.rows.find(
          (row) =>
            (row.kind === 'user' || row.kind === 'bot') &&
            row.messageTarget &&
            messageTargetKey(row.messageTarget) === messageTargetKey(target),
        );
      const land = () => {
        let attempts = 0;
        const attempt = () => {
          if (visit.current !== attemptId || current.current.chatId !== chatId) return;
          const row = find();
          if (row) {
            list.current?.scrollToKey(row.key, 'center');
            const element = scroller.current?.querySelector<HTMLElement>(
              `[data-row-key="${CSS.escape(row.key)}"] [data-message]`,
            );
            if (element) {
              element.focus({ preventScroll: true });
              element.classList.add('animate-pulse-bot');
              setTimeout(() => element.classList.remove('animate-pulse-bot'), 700);
              return;
            }
          }
          if (++attempts < 120) frame.current = requestAnimationFrame(attempt);
          else toast.show('That message is no longer in this conversation.');
        };
        attempt();
      };
      if (find()) land();
      else
        void loadAround(client, chatId, { entry: target.entryId }).then((ok) => {
          if (visit.current !== attemptId || current.current.chatId !== chatId) return;
          if (ok) land();
          else toast.show('That message is no longer in this conversation.');
        });
    },
    [chatId, client, begin, list, scroller, toast],
  );
}
