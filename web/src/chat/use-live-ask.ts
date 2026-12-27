import { useDismissed } from '@/lib';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { askQueue } from '@/transcript';
import { useArrivalFocus } from '@/decision-cards';
import type { WorkspaceValue } from '@/workspace-context';
import { useAskReach } from './use-ask-reach';

const NOTICE_MS = 8000;

export function useLiveAsk({
  ws: { state, bot, chat, chatId },
  ready,
  scroller,
  placed,
  begin,
}: {
  ws: WorkspaceValue;
  ready: boolean;
  scroller: RefObject<HTMLDivElement | null>;
  placed: unknown;
  begin: () => void;
}) {
  const dismissed = useDismissed();
  const liveAsk = useMemo(
    () => (chat && bot ? askQueue(state, chat.id, undefined, dismissed).live : null),
    [state, chat, bot, dismissed],
  );
  const showAsk = useAskReach({ ask: liveAsk, scroller, placed, begin });
  const [arrivalNotice, setArrivalNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const announceArrival = useCallback(() => {
    clearTimeout(noticeTimer.current);
    setArrivalNotice(`${bot?.name ?? 'Your bot'} needs you. The card is above the message box.`);
    noticeTimer.current = setTimeout(() => setArrivalNotice(null), NOTICE_MS);
  }, [bot?.name]);
  useEffect(() => {
    setArrivalNotice(null);
    return () => clearTimeout(noticeTimer.current);
  }, [chatId]);
  useArrivalFocus(chatId ?? null, liveAsk, ready, announceArrival);
  return { showAsk, arrivalNotice };
}
