import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import type { Row } from '@/transcript';
import { useSendMotion } from './use-send-motion';
import type { Sending } from '@/workspace-context';
import {
  acceptedSends,
  dropAccepted,
  subscribeAccepted,
  type AcceptedSend,
} from './composer-send-state';

export type SentText = AcceptedSend & { accepted: boolean };

const arrivedSince = (
  rows: readonly Row[],
  before: ReadonlySet<string>,
  claimed: ReadonlyMap<string, number>,
  text: string,
) =>
  rows.find(
    (row) =>
      (row.kind === 'user' || row.kind === 'queued-user') &&
      !before.has(row.key) &&
      !claimed.has(row.key) &&
      row.text.trim() === text.trim(),
  );

export function useSentText(
  chatId: string | null,
  sending: Sending | null,
  rows: readonly Row[],
  scroller: RefObject<HTMLElement | null>,
) {
  const accepted = useSyncExternalStore(subscribeAccepted, () => acceptedSends(chatId));
  const seen = useRef(new Map<number, Set<string>>());
  const all: SentText[] = accepted.map((send) => ({ ...send, accepted: true }));
  if (sending?.text && !all.some((send) => send.started === sending.started))
    all.push({
      started: sending.started,
      text: sending.text,
      replyTo: sending.replyTo,
      files: sending.files,
      accepted: false,
    });
  for (const send of all)
    if (!seen.current.has(send.started))
      seen.current.set(send.started, new Set(rows.map((row) => row.key)));
  const waiting: SentText[] = [];
  const claimed = new Map<string, number>();
  const messages = all.map((send) => {
    const saved = arrivedSince(rows, seen.current.get(send.started)!, claimed, send.text);
    if (saved) claimed.set(saved.key, send.started);
    else waiting.push(send);
    return { id: send.started, accepted: send.accepted, saved: saved?.key };
  });
  const sentHeights = useSendMotion(scroller, messages);
  useEffect(() => {
    const active = new Set(all.map((send) => send.started));
    for (const started of seen.current.keys()) {
      if (!active.has(started)) seen.current.delete(started);
    }
    if (!chatId || !claimed.size) return;
    for (const send of waiting) {
      const before = seen.current.get(send.started);
      for (const key of claimed.keys()) before?.add(key);
    }
    dropAccepted(chatId, new Set(claimed.values()));
  });
  useEffect(() => {
    const times = seen.current;
    return () => {
      times.clear();
      if (chatId) dropAccepted(chatId);
    };
  }, [chatId]);
  return { sentText: waiting, sentHeights };
}
