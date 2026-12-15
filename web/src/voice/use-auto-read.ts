import { useEffect, useRef } from 'react';
import type { Row } from '@/transcript';
import { repliesAfter } from './fresh-replies';
import { useReadAloud } from './use-read-aloud';

export const messageSpeechId = (chatId: string | null, receivedId: number | null, text: string) =>
  `${chatId}|${receivedId ?? text.slice(0, 80)}`;

export function useAutoRead({
  rows,
  chatId,
  loading,
  botName,
}: {
  rows: Row[];
  chatId: string | null;
  loading: boolean;
  botName: string;
}) {
  const { read, settings } = useReadAloud();
  const seen = useRef<{ chatId: string | null; keys: Set<string> | null; newest: string | null }>({
    chatId: null,
    keys: null,
    newest: null,
  });
  const latest = useRef({ read, settings });
  useEffect(() => {
    latest.current = { read, settings };
  });

  useEffect(() => {
    if (loading) return;
    const bots = rows.filter((row): row is Extract<Row, { kind: 'bot' }> => row.kind === 'bot');
    if (seen.current.chatId !== chatId || !seen.current.keys) {
      seen.current = {
        chatId,
        keys: new Set(bots.map((row) => row.key)),
        newest: bots.at(-1)?.key ?? null,
      };
      return;
    }
    const fresh = repliesAfter(bots, seen.current.newest, seen.current.keys);
    for (const row of bots) seen.current.keys.add(row.key);
    if (bots.length) seen.current.newest = bots.at(-1)!.key;
    if (!fresh.length) return;
    const newest = fresh.at(-1)!;
    const { settings: current, read: speak } = latest.current;
    if (current?.autoRead && document.visibilityState === 'visible')
      speak(messageSpeechId(chatId, newest.receivedId, newest.text), botName, newest.text);
  }, [rows, chatId, loading, botName]);
}
