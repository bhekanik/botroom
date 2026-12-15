import { useEffect, useRef, type KeyboardEvent } from 'react';

export type HistoryCursor = { index: number; draft: string } | null;
type Step = { cursor: HistoryCursor; text: string } | null;

export function recallList(sent: readonly string[]): string[] {
  const list: string[] = [];
  for (let at = sent.length - 1; at >= 0; at--) {
    const text = sent[at]!.trim();
    if (text && text !== list.at(-1)) list.push(text);
  }
  return list;
}

export function older(list: readonly string[], cursor: HistoryCursor, text: string): Step {
  const index = cursor ? cursor.index + 1 : 0;
  if (index >= list.length) return null;
  return { cursor: { index, draft: cursor ? cursor.draft : text }, text: list[index]! };
}

export function newer(list: readonly string[], cursor: HistoryCursor): Step {
  if (!cursor) return null;
  if (cursor.index === 0) return { cursor: null, text: cursor.draft };
  return { cursor: { ...cursor, index: cursor.index - 1 }, text: list[cursor.index - 1]! };
}

export function useComposerHistory({
  sent,
  resetKey,
  apply,
}: {
  sent: readonly string[];
  resetKey: string;
  apply: (text: string) => void;
}) {
  const cursor = useRef<HistoryCursor>(null);
  useEffect(() => {
    cursor.current = null;
  }, [resetKey]);
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return false;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
    if (event.nativeEvent.isComposing) return false;
    const field = event.currentTarget;
    if (field.selectionStart !== field.selectionEnd) return false;
    const value = field.value;
    const caret = field.selectionStart;
    const list = recallList(sent);
    if (cursor.current && value !== list[cursor.current.index]) cursor.current = null;
    let step: Step = null;
    if (event.key === 'ArrowUp') {
      if (value.slice(0, caret).includes('\n')) return false;
      if (!cursor.current && value.trim()) return false;
      step = older(list, cursor.current, value);
    } else {
      if (value.slice(caret).includes('\n')) return false;
      step = newer(list, cursor.current);
    }
    if (!step) return false;
    event.preventDefault();
    cursor.current = step.cursor;
    apply(step.text);
    return true;
  };
  return {
    onKeyDown,
    edited: () => {
      cursor.current = null;
    },
  };
}
