import type { RefObject } from 'react';
import type { WorkspaceValue } from '@/workspace-context';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, leaveReceipt, markSeen } from '@/data';
import { type Row } from '@/transcript';
import { expectReceiptEcho, useLive } from '@/live';
import { canMarkRead, visibleReceiptIds } from './receipts';
import { applyReceipt, patchableReceipt } from './receipt-patch';

type ConversationReceiptInput = Pick<
  WorkspaceValue,
  'state' | 'chatId' | 'refresh' | 'loadingChat' | 'settled' | 'chat'
> & {
  context: string;
  scroller: RefObject<HTMLDivElement | null>;
  rows: Row[];
};

export function useConversationReceipts({
  state,
  chatId,
  context,
  scroller,
  refresh,
  loadingChat,
  settled,
  rows,
  chat,
}: ConversationReceiptInput) {
  const live = useLive().status === 'live';
  const client = useQueryClient();
  const shown = useRef(state);
  useLayoutEffect(() => {
    shown.current = state;
  }, [state]);
  const reading = useRef(false);
  const retries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latestRead = useRef<() => Promise<void>>(undefined);
  useEffect(() => {
    retries.current = 0;
    return () => clearTimeout(retryTimer.current);
  }, [chatId, context]);
  const offered = useRef<{ chat: string; ids: Set<number> }>({ chat: '', ids: new Set() });
  const readVisible = useCallback(async () => {
    const el = scroller.current;
    const listed = new Set((state.attention?.unread ?? []).map((e) => e.id));
    const truncated =
      (state.attention?.chats.find((c) => c.chatId === chatId)?.unread ?? 0) > listed.size;
    if (!el || !chatId || !settled || reading.current || !listed.size || !canMarkRead(document))
      return;
    if (offered.current.chat !== chatId) offered.current = { chat: chatId, ids: new Set() };
    const items = [...el.querySelectorAll<HTMLElement>('[data-received]')].map((node) => ({
      id: Number(node.dataset.received),
      rect: node.getBoundingClientRect(),
    }));
    const candidates = truncated
      ? new Set(
          items
            .map((item) => item.id)
            .filter((id) => listed.has(id) || !offered.current.ids.has(id)),
        )
      : listed;
    const ids = visibleReceiptIds(items, el.getBoundingClientRect(), window, candidates);
    if (!ids.length) return;
    reading.current = true;
    const patch = live && patchableReceipt(shown.current, ids);
    const forget = patch ? expectReceiptEcho(ids) : null;
    try {
      await leaveReceipt({ chatId, context, eventIds: ids as [number, ...number[]] });
      retries.current = 0;
      clearTimeout(retryTimer.current);
      for (const id of ids) offered.current.ids.add(id);
      if (patch) applyReceipt(client, chatId, ids);
      else if (!live) await refresh();
    } catch (error) {
      forget?.();
      if (patch) void client.invalidateQueries({ queryKey: ['state'], refetchType: 'none' });
      if (
        latestRead.current === readVisible &&
        retries.current < 3 &&
        error instanceof ApiError &&
        (error.network || (error.status ?? 0) >= 500)
      ) {
        clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(
          () => void latestRead.current?.(),
          500 * 2 ** retries.current++,
        );
      }
    } finally {
      reading.current = false;
    }
  }, [
    state.attention?.unread,
    state.attention?.chats,
    chatId,
    settled,
    live,
    context,
    refresh,
    client,
    scroller,
  ]);
  useEffect(() => {
    latestRead.current = readVisible;
    return () => {
      latestRead.current = undefined;
    };
  }, [readVisible]);
  const receiptTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const scheduleReceipts = useCallback(() => {
    clearTimeout(receiptTimer.current);
    receiptTimer.current = setTimeout(() => void readVisible(), 250);
  }, [readVisible]);
  useEffect(() => {
    scheduleReceipts();
  }, [rows, scheduleReceipts]);
  useEffect(() => {
    document.addEventListener('visibilitychange', scheduleReceipts);
    window.addEventListener('focus', scheduleReceipts);
    window.addEventListener('resize', scheduleReceipts);
    window.addEventListener('online', scheduleReceipts);
    return () => {
      clearTimeout(receiptTimer.current);
      document.removeEventListener('visibilitychange', scheduleReceipts);
      window.removeEventListener('focus', scheduleReceipts);
      window.removeEventListener('resize', scheduleReceipts);
      window.removeEventListener('online', scheduleReceipts);
    };
  }, [scheduleReceipts]);

  const failedRun =
    chat && ['failed', 'interrupted', 'expired'].includes(chat.lastRunStatus ?? '')
      ? (chat.lastRunId ?? null)
      : null;
  const markedSeen = useRef(new Set<string>());
  const unseen = [
    failedRun,
    ...(state.attention?.items ?? [])
      .filter((item) => item.chatId === chatId && item.kind === 'failure')
      .map((item) => item.target)
      .filter((target) => target.startsWith('job-')),
  ]
    .filter((id) => id !== null)
    .join('\n');
  useEffect(() => {
    if (!chatId || !unseen || !context || loadingChat || !settled) return;
    const mark = () => {
      if (!canMarkRead(document)) return;
      for (const runId of unseen.split('\n')) {
        if (markedSeen.current.has(runId)) continue;
        markedSeen.current.add(runId);
        markSeen({ chatId, runId, context }).then(
          () => void refresh().catch(() => undefined),
          () => markedSeen.current.delete(runId),
        );
      }
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    window.addEventListener('focus', mark);
    return () => {
      document.removeEventListener('visibilitychange', mark);
      window.removeEventListener('focus', mark);
    };
  }, [chatId, unseen, context, loadingChat, settled, refresh]);

  return scheduleReceipts;
}
