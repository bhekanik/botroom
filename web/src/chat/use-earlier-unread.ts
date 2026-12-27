import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { WorkspaceState } from '@/data';
import { unreadEventsForChat, type Row } from '@/transcript';
import type { TranscriptHandle } from './TranscriptList';
import type { useUnreadVisit } from './use-unread-visit';

const SEEN_PX = 48;
const NOTHING = { chat: null, count: 0 };

type Input = {
  chatId: string | null;
  ready: boolean;
  attention: WorkspaceState['attention'];
  visit: Pick<
    ReturnType<typeof useUnreadVisit>,
    'boundary' | 'boundaryAboveWindow' | 'showBoundary'
  >;
  rows: Row[];
  list: RefObject<TranscriptHandle | null>;
  scroller: RefObject<HTMLDivElement | null>;
  moved: RefObject<boolean>;
  landOnDivider: () => void;
  readAll: () => void;
};

const receivedOf = (row: Row) =>
  row.kind === 'bot' || row.kind === 'failure' ? row.receivedId : null;

export function useEarlierUnread({
  chatId,
  ready,
  attention,
  visit: { boundary, boundaryAboveWindow, showBoundary },
  rows,
  list,
  scroller,
  moved,
  landOnDivider,
  readAll,
}: Input) {
  const [counted, setCounted] = useState<{ chat: string | null; count: number }>(NOTHING);
  const reached = useRef<string | null>(null);

  const measure = useCallback(() => {
    if (reached.current !== chatId) reached.current = null;
    const el = scroller.current;
    if (!el || !ready || !boundary || reached.current) return 0;
    const top = el.scrollTop;
    const boundaryKey = boundaryAboveWindow
      ? rows.find((row) => row.kind === 'bot' && String(row.entryId) === boundary)?.key
      : 'new-messages';
    const place = boundaryKey ? list.current?.bounds(boundaryKey) : null;
    if (place ? place.start >= top : !boundaryAboveWindow) {
      if (moved.current) reached.current = chatId;
      return 0;
    }
    const events = unreadEventsForChat(attention, chatId);
    const unreadIds = new Set(events.map((event) => event.id));
    const unreadKeys = new Set(events.map((event) => event.messageKey));
    const total = attention?.chats.find((chat) => chat.chatId === chatId)?.unread ?? 0;
    const inOrBelowView = rows.filter((row, index) => {
      if (row.kind !== 'bot' && row.kind !== 'failure') return false;
      const id = receivedOf(row);
      const key = row.kind === 'failure' && row.key.startsWith('f-') ? row.key.slice(2) : row.key;
      if ((id === null || !unreadIds.has(id)) && !unreadKeys.has(key)) return false;
      const bounds = list.current?.bounds(row.key, index);
      return !bounds || bounds.end - top >= Math.min(SEEN_PX, bounds.end - bounds.start);
    }).length;
    return Math.max(0, total - inOrBelowView);
  }, [attention, boundary, boundaryAboveWindow, chatId, list, moved, ready, rows, scroller]);

  const countEarlierUnread = useCallback(() => {
    const count = measure();
    setCounted((last) =>
      last.chat === chatId && last.count === count ? last : { chat: chatId, count },
    );
  }, [chatId, measure]);

  useLayoutEffect(() => {
    countEarlierUnread();
    const frame = requestAnimationFrame(countEarlierUnread);
    return () => cancelAnimationFrame(frame);
  }, [countEarlierUnread]);

  const jumpToEarlier = () => {
    reached.current = chatId;
    setCounted({ chat: chatId, count: 0 });
    showBoundary();
    landOnDivider();
    readAll();
    scroller.current?.focus({ preventScroll: true });
  };
  return {
    earlierUnread: counted.chat === chatId ? counted.count : 0,
    countEarlierUnread,
    jumpToEarlier,
  };
}
