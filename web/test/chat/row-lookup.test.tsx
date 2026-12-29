import { createRef } from 'react';
import { fireEvent, render } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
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

test('moving the viewport reuses unchanged replies and still shows edits to a visible reply', () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({
    kind: 'bot' as const,
    key: 'message-' + i,
    entryId: i,
    text: 'Reply ' + i,
    date: null,
    receivedId: i,
    runStart: true,
  }));
  const scroller = { current: document.createElement('div') };
  const reply = vi.fn((row: Row) => (row.kind === 'bot' ? row.text : null));
  const view = render(<TranscriptList rows={rows} scroller={scroller} render={reply} />);
  fireEvent.scroll(scroller.current, { target: { scrollTop: 0 } });
  const visible = view.getByText('Reply 2');
  reply.mockClear();
  fireEvent.scroll(scroller.current, { target: { scrollTop: 80 } });
  expect(view.getByText('Reply 2')).toBe(visible);
  expect(reply).toHaveBeenCalled();
  expect(reply).not.toHaveBeenCalledWith(rows[2]);

  const edited = rows.map((row, i) => (i === 2 ? { ...row, text: 'Edited reply' } : row));
  view.rerender(<TranscriptList rows={edited} scroller={scroller} render={reply} />);
  expect(view.getByText('Edited reply')).toBe(visible);
});
