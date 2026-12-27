import { createRef } from 'react';
import { render } from '@testing-library/react';
import { expect, test } from 'vitest';
import { TranscriptList, type TranscriptHandle } from '@/chat/TranscriptList';
import type { Row } from '@/transcript';

test('measuring the latest 50 replies avoids scanning the full history for each reply', () => {
  let reads = 0;
  const rows = Array.from({ length: 1000 }, (_, i): Row => ({
    kind: 'bot',
    get key() {
      reads++;
      return 'message-' + i;
    },
    entryId: i,
    text: 'Reply',
    date: null,
    receivedId: i,
    runStart: true,
  }));
  const list = createRef<TranscriptHandle>();
  const scroller = { current: document.createElement('div') };
  render(<TranscriptList ref={list} rows={rows} scroller={scroller} render={() => null} />);
  reads = 0;
  for (let i = 950; i < rows.length; i++) {
    expect(list.current?.bounds('message-' + i, i)).toBeTruthy();
  }
  expect(reads).toBe(50);
  expect(list.current?.bounds('message-951', 12)).toEqual(list.current?.bounds('message-951'));
});
