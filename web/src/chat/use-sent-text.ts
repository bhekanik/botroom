import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Row } from '@/transcript';
import type { Sending } from '@/workspace-context';
import { acceptedSends, dropAccepted, subscribeAccepted } from './composer-send-state';

export type SentText = { started: number; text: string; accepted: boolean };

export const arrivedSince = (rows: readonly Row[], before: ReadonlySet<string>, text: string) =>
  rows.some(
    (row) =>
      (row.kind === 'user' || row.kind === 'queued-user') &&
      !before.has(row.key) &&
      row.text.trim() === text.trim(),
  );

export function useSentText(
  chatId: string | null,
  sending: Sending | null,
  rows: readonly Row[],
): readonly SentText[] {
  const accepted = useSyncExternalStore(subscribeAccepted, () => acceptedSends(chatId));
  const seen = useRef(new Map<number, ReadonlySet<string>>());
  const all: SentText[] = accepted.map((send) => ({ ...send, accepted: true }));
  if (sending?.text && !all.some((send) => send.started === sending.started))
    all.push({ started: sending.started, text: sending.text, accepted: false });
  for (const send of all)
    if (!seen.current.has(send.started))
      seen.current.set(send.started, new Set(rows.map((row) => row.key)));
  const waiting = all.filter(
    (send) => !arrivedSince(rows, seen.current.get(send.started)!, send.text),
  );
  useEffect(() => {
    if (!chatId || waiting.length === all.length) return;
    const open = new Set(waiting.map((send) => send.started));
    dropAccepted(
      chatId,
      new Set(all.flatMap((send) => (open.has(send.started) ? [] : [send.started]))),
    );
  });
  useEffect(() => {
    const times = seen.current;
    return () => {
      times.clear();
      if (chatId) dropAccepted(chatId);
    };
  }, [chatId]);
  return waiting;
}
