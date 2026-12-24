import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { prefersReducedMotion } from '@/decision-cards';
import type { WorkspaceValue } from '@/workspace-context';
import type { Row } from '@/transcript';
import type { TranscriptHandle } from './TranscriptList';
import { sendingInto } from './send-feedback';
import { useSettleTimers } from './use-settle-timers';

type Followed = {
  chat: string | undefined;
  count: number;
  first?: string | undefined;
  last?: string | undefined;
  streaming: boolean;
  at: number;
};

const RAPID_FOLLOW_MS = 350;

function scrollTranscript(element: HTMLElement, top: number, smooth = false) {
  if (typeof element.scrollTo === 'function')
    element.scrollTo({ top, behavior: smooth ? 'smooth' : 'instant' });
  else element.scrollTop = top;
}

const wasPrepended = (before: Followed, chatId: string, rows: Row[]) =>
  before.chat === chatId &&
  rows.length > before.count &&
  rows.at(-1)?.key === before.last &&
  rows[0]?.key !== before.first;

const awayFromBottom = (element: HTMLElement) =>
  !prefersReducedMotion() && element.scrollHeight - element.clientHeight - element.scrollTop > 1;

export function useTranscriptScroll({
  scroller,
  list,
  rows,
  chatId,
  botId,
  loadingChat,
  anchor,
  anchorPending,
  sending,
  card,
  at,
}: {
  scroller: RefObject<HTMLDivElement | null>;
  list: RefObject<TranscriptHandle | null>;
  rows: Row[];
  chatId: string | null | undefined;
  botId: string | undefined;
  loadingChat: boolean;
  anchor: string | null;
  anchorPending: boolean;
  sending: WorkspaceValue['sending'];
  card: string | undefined;
  at: string | undefined;
}) {
  const nearBottom = useRef(true);
  const landed = useRef<string | null>(null);
  const moved = useRef(false);
  const dividerWanted = useRef<string | null>(null);
  const [dividerJump, setDividerJump] = useState(0);
  const sentAt = useRef<number | null>(null);
  const intentAt = useRef(0);
  const following = useRef(false);
  const followed = useRef<Followed>({
    chat: undefined,
    count: 0,
    streaming: false,
    at: 0,
  });
  const settle = useSettleTimers(chatId);
  const markIntent = () => {
    moved.current = true;
    intentAt.current = performance.now();
    if (following.current) {
      following.current = false;
      const element = scroller.current;
      if (element) scrollTranscript(element, element.scrollTop);
    }
  };
  const followCard = useCallback(
    (since: number) => {
      const el = scroller.current;
      if (el && nearBottom.current && intentAt.current <= since) el.scrollTop = el.scrollHeight;
    },
    [scroller],
  );
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || loadingChat || !chatId || anchorPending) return;
    if (landed.current !== chatId) {
      landed.current = chatId;
      moved.current = false;
      following.current = false;
      settle.stop();
      const onDivider =
        dividerWanted.current === chatId && !!anchor && !!list.current?.has('new-messages');
      dividerWanted.current = null;
      const land = () => {
        if (moved.current) return;
        if (onDivider) list.current?.scrollToKey('new-messages', 'start', 64);
        else el.scrollTop = el.scrollHeight;
      };
      const linked = !!card || !!at;
      if (!linked) {
        land();
        settle.start(land);
      }
      nearBottom.current = !onDivider && !linked;
      return;
    }
    const sent = sendingInto(sending, botId, chatId);
    if (sent && sentAt.current !== sent.started) {
      sentAt.current = sent.started;
      settle.stop();
      following.current = false;
      nearBottom.current = true;
      scrollTranscript(el, el.scrollHeight);
      return;
    }
    const previous = followed.current;
    const prepended = wasPrepended(previous, chatId, rows);
    const streaming = rows.some((row) => row.kind === 'live');
    const now = performance.now();
    const rapidOrStreaming =
      streaming ||
      previous.streaming ||
      (previous.chat === chatId &&
        (rows.at(-1)?.key === previous.last || now - previous.at < RAPID_FOLLOW_MS));
    followed.current = {
      chat: chatId,
      count: rows.length,
      first: rows[0]?.key,
      last: rows.at(-1)?.key,
      streaming,
      at: now,
    };
    if (nearBottom.current && !prepended) {
      const smooth = !rapidOrStreaming && awayFromBottom(el);
      following.current = smooth;
      scrollTranscript(el, el.scrollHeight, smooth);
    }
  }, [
    rows,
    chatId,
    loadingChat,
    anchor,
    anchorPending,
    sending,
    settle,
    card,
    at,
    botId,
    scroller,
    list,
    dividerJump,
  ]);
  const beginLanding = useCallback(() => {
    moved.current = true;
    settle.stop();
  }, [settle]);
  const landOnDivider = useCallback(() => {
    landed.current = null;
    dividerWanted.current = chatId ?? null;
    setDividerJump((jump) => jump + 1);
  }, [chatId]);
  return { nearBottom, following, moved, markIntent, followCard, beginLanding, landOnDivider };
}
