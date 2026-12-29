import { useRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stateKey, type WorkspaceState } from '@/data';
import { buildTranscript, unreadEventsForChat, unreadLanding, type Row } from '@/transcript';
import type { TranscriptHandle } from '@/chat/TranscriptList';
import { useEarlierUnread } from '@/chat/use-earlier-unread';
import { useUnreadVisit } from '@/chat/use-unread-visit';
import { useTranscriptScroll } from '@/chat/use-transcript-scroll';
import { BOT, CHAT, snapshot } from '../workspace/harness';

const ROW = 300;
const VIEW = 400;

const reply = (id: number): Row => ({
  kind: 'bot',
  key: `m${id}`,
  entryId: id,
  text: `Reply ${id}`,
  date: null,
  receivedId: id,
  runStart: true,
});

const divider: Row = { kind: 'new-messages', key: 'new-messages' };

function transcript(rows: Row[]) {
  const el = document.createElement('div');
  Object.defineProperty(el, 'scrollHeight', { value: rows.length * ROW });
  Object.defineProperty(el, 'clientHeight', { value: VIEW });
  let top = 0;
  Object.defineProperty(el, 'scrollTop', {
    get: () => top,
    set: (value: number) => {
      top = Math.max(0, Math.min(value, rows.length * ROW - VIEW));
    },
  });
  const at = (key: string) => rows.findIndex((row) => row.key === key);
  const list: TranscriptHandle = {
    has: (key) => at(key) >= 0,
    bounds: (key) => (at(key) < 0 ? null : { start: at(key) * ROW, end: (at(key) + 1) * ROW }),
    scrollToKey: (key) => {
      if (at(key) < 0) return false;
      el.scrollTop = at(key) * ROW;
      return true;
    },
  };
  return { el, list };
}

const attention = (ids: number[], unread = ids.length): WorkspaceState['attention'] => ({
  context: 'session',
  count: 1,
  chats: [
    { chatId: 'c1', botId: 'b1', unread, replies: unread, failures: 0, pending: 0, actionable: 0 },
  ],
  items: [],
  received: [],
  unread: ids.map((id) => ({ id, chatId: 'c1', messageKey: `["${id}",0]`, kind: 'reply' })),
});

function open({
  rows,
  unread,
  total,
  boundaryAboveWindow = false,
  card,
}: {
  rows: Row[];
  unread: number[];
  total?: number;
  boundaryAboveWindow?: boolean;
  card?: string;
}) {
  const { el, list } = transcript(rows);
  const showBoundary = vi.fn();
  const readAll = vi.fn();
  const visit = { boundary: String(unread[0]), boundaryAboveWindow, showBoundary };
  const seen = attention(unread, total);
  const view = renderHook(() => {
    const scroller = useRef<HTMLDivElement | null>(el);
    const handle = useRef<TranscriptHandle | null>(list);
    const scroll = useTranscriptScroll({
      scroller,
      list: handle,
      rows,
      chatId: 'c1',
      botId: 'b1',
      loadingChat: false,
      anchor: '["1",0]',
      anchorPending: false,
      sending: null,
      card,
      at: undefined,
    });
    const earlier = useEarlierUnread({
      chatId: 'c1',
      ready: !card,
      attention: seen,
      visit,
      rows,
      list: handle,
      scroller,
      moved: scroll.moved,
      landOnDivider: scroll.landOnDivider,
      readAll,
    });
    return { ...scroll, ...earlier };
  });
  const scrollTo = (top: number) =>
    act(() => {
      view.result.current.markIntent();
      el.scrollTop = top;
      view.result.current.countEarlierUnread();
    });
  return { el, view, showBoundary, readAll, scrollTo };
}

const five = [divider, reply(1), reply(2), reply(3), reply(4), reply(5)];

describe('opening a conversation with unread replies', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each([
    ['session', 3, '1'],
    ['another session', 3, null],
    ['session', 1, null],
  ] as const)(
    'a pending chat uses only newer unread items from the same session (%s, %i)',
    async (context, updatedAt, expected) => {
      const client = new QueryClient();
      const chat = snapshot({
        attention: attention([]),
        view: { entries: [{ id: '1', type: 'message' }], docs: {} },
      });
      const home = snapshot({
        attention: {
          ...attention([], 1),
          context,
          items: [
            {
              chatId: 'c1',
              kind: 'result',
              target: 'received-1',
              eventId: 1,
              messageKey: '["1",0]',
              at: 1000,
            },
          ],
        },
      });
      client.setQueryData(stateKey('c1'), chat, { updatedAt: 2 });
      client.setQueryData(stateKey(null), home, { updatedAt });
      await client.invalidateQueries({ queryKey: ['state'], refetchType: 'none' });
      const visit = renderHook(
        () => useUnreadVisit({ state: chat, chatId: 'c1', loadingChat: false, context: 'session' }),
        {
          wrapper: ({ children }) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
          ),
        },
      );
      expect(visit.result.current.boundary).toBe(expected);
      expect(visit.result.current.attention?.unread).toEqual([]);
      expect(chat.attention?.items).toEqual([]);
      visit.unmount();
      client.clear();
    },
  );

  it('lands on the latest message and counts the unread replies above the view', () => {
    const { el, view } = open({ rows: five, unread: [1, 2, 3, 4, 5] });
    expect(el.scrollTop).toBe(five.length * ROW - VIEW);
    expect(view.result.current.earlierUnread).toBe(3);
  });

  it('uses the exact unread count when the first unread reply is above the window', () => {
    const { view } = open({
      rows: five,
      unread: [1, 2, 3, 4, 5],
      total: 240,
      boundaryAboveWindow: true,
    });
    expect(view.result.current.earlierUnread).toBe(238);
  });

  it('goes to the divider when asked and offers nothing more in that visit', () => {
    const { el, view, showBoundary, readAll, scrollTo } = open({
      rows: five,
      unread: [1, 2, 3, 4, 5],
    });
    act(() => view.result.current.jumpToEarlier());
    expect(showBoundary).toHaveBeenCalledOnce();
    expect(readAll).toHaveBeenCalledOnce();
    expect(el.scrollTop).toBe(0);
    expect(view.result.current.earlierUnread).toBe(0);
    scrollTo(five.length * ROW);
    expect(view.result.current.earlierUnread).toBe(0);
  });

  it('counts down as the person scrolls up and stops at the divider', () => {
    const { view, readAll, scrollTo } = open({ rows: five, unread: [1, 2, 3, 4, 5] });
    scrollTo(ROW * 2);
    expect(view.result.current.earlierUnread).toBe(1);
    scrollTo(0);
    expect(view.result.current.earlierUnread).toBe(0);
    scrollTo(five.length * ROW);
    expect(view.result.current.earlierUnread).toBe(0);
    expect(readAll).not.toHaveBeenCalled();
  });

  it('offers nothing when every unread reply is in view', () => {
    const { view } = open({ rows: [reply(1), reply(2), divider, reply(3)], unread: [3] });
    expect(view.result.current.earlierUnread).toBe(0);
  });

  it('leaves a link to one card where the link lands', () => {
    const { el, view } = open({ rows: five, unread: [1, 2, 3, 4, 5], card: 'policy-1' });
    expect(el.scrollTop).toBe(0);
    expect(view.result.current.earlierUnread).toBe(0);
  });

  it('places the divider and earlier count from attention items before chat unread refreshes', () => {
    const itemOnlyAttention: WorkspaceState['attention'] = {
      context: 'session',
      count: 4,
      chats: [
        {
          chatId: 'c1',
          botId: 'b1',
          unread: 4,
          replies: 4,
          failures: 0,
          pending: 0,
          actionable: 0,
        },
      ],
      items: [1, 2, 3, 4].map((id) => ({
        chatId: 'c1',
        kind: 'result',
        target: `received-${id}`,
        eventId: id,
        messageKey: `["${id}",0]`,
        at: id * 1000,
      })),
      received: [],
      unread: [],
    };
    const events = unreadEventsForChat(itemOnlyAttention, 'c1');
    expect(events.map((event) => event.id)).toEqual([1, 2, 3, 4]);
    const landing = unreadLanding(events, new Set(['1', '2', '3', '4']));
    expect(landing.oldest?.entryId).toBe('1');
    expect(landing.anchor?.messageKey).toBe('["1",0]');

    const state = snapshot({
      bots: [{ ...BOT, id: 'b1' }],
      chats: [{ ...CHAT, id: 'c1', botId: 'b1' }],
      attention: itemOnlyAttention,
      view: {
        chatId: 'c1',
        entries: [1, 2, 3, 4].map((id) => ({
          id: String(id),
          kind: 'botroom.reply',
          model: [
            {
              role: 'assistant',
              content: [{ type: 'text', text: `Reply ${id}` }],
              timestamp: id * 1000,
            },
          ],
        })),
        window: { hasEarlier: false, hasLater: false },
        docs: [],
        receipts: [],
      },
    });
    const built = buildTranscript(state, 'c1', 'b1', landing.anchor?.messageKey ?? null);
    const botRows = built.filter((row) => row.kind === 'bot');
    expect(built.some((row) => row.kind === 'new-messages')).toBe(true);
    expect(botRows.map((row) => row.receivedId)).toEqual([1, 2, 3, 4]);

    const keyRows: Row[] = [
      divider,
      ...[1, 2, 3, 4].map((id): Row => ({
        kind: 'bot',
        key: `["${id}",0]`,
        entryId: id,
        text: `Reply ${id}`,
        date: null,
        receivedId: null,
        runStart: true,
      })),
    ];
    const { el, list } = transcript(keyRows);
    const view = renderHook(() => {
      const scroller = useRef<HTMLDivElement | null>(el);
      const handle = useRef<TranscriptHandle | null>(list);
      const scroll = useTranscriptScroll({
        scroller,
        list: handle,
        rows: keyRows,
        chatId: 'c1',
        botId: 'b1',
        loadingChat: false,
        anchor: '["1",0]',
        anchorPending: false,
        sending: null,
        card: undefined,
        at: undefined,
      });
      return useEarlierUnread({
        chatId: 'c1',
        ready: true,
        attention: itemOnlyAttention,
        visit: { boundary: '1', boundaryAboveWindow: false, showBoundary: vi.fn() },
        rows: keyRows,
        list: handle,
        scroller,
        moved: scroll.moved,
        landOnDivider: scroll.landOnDivider,
        readAll: vi.fn(),
      });
    });
    expect(view.result.current.earlierUnread).toBe(2);
  });
});
