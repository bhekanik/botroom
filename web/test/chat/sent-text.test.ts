import { act, renderHook } from '@testing-library/react';
import { expect, test } from 'vitest';
import { acceptSend, acceptedSends } from '@/chat/composer-send-state';
import { useSentText } from '@/chat/use-sent-text';
import type { Row } from '@/transcript';

test('one arriving row cannot confirm two pending messages with the same words', () => {
  const text = 'Yes';
  const chat = 'same-text';
  const old: Row = { kind: 'user', key: 'old', text, date: null };
  const first: Row = { ...old, key: 'first' };
  const second: Row = { ...old, key: 'second' };
  const { result, rerender } = renderHook<ReturnType<typeof useSentText>, Row[]>(
    (rows: Row[]) => useSentText(chat, null, rows, { current: null }),
    {
      initialProps: [old],
    },
  );
  act(() => {
    acceptSend(chat, { text, started: 1 });
    acceptSend(chat, { text, started: 2 });
  });
  expect(result.current.sentText).toHaveLength(2);
  rerender([old, first]);
  expect(result.current.sentText).toEqual([{ text, started: 2, accepted: true }]);
  expect(acceptedSends(chat)).toEqual([{ text, started: 2 }]);
  rerender([old, first, second]);
  expect(result.current.sentText).toHaveLength(0);
  expect(acceptedSends(chat)).toHaveLength(0);
});

test('an early queued row leaves unrelated pending text alone', () => {
  const chatId = 'early';
  const other = { text: 'Later', started: 1 };
  const sending = { chatId, botId: 'bot', text: 'Now', started: 2 };
  const { result, rerender } = renderHook<ReturnType<typeof useSentText>, Row[]>(
    (rows: Row[]) => useSentText(chatId, sending, rows, { current: null }),
    { initialProps: [] },
  );
  act(() => acceptSend(chatId, other));
  const before = acceptedSends(chatId);
  rerender([{ kind: 'queued-user', key: 'queued', text: sending.text }]);
  expect(result.current.sentText).toEqual([{ ...other, accepted: true }]);
  expect(acceptedSends(chatId)).toBe(before);
});
