import { visibleReceiptIds, canMarkRead } from '@/chat/receipts';

test('receipts go only for replies on screen, and never while hidden, unfocused or under a dialog', () => {
  const items = [
    { id: 1, rect: { top: -100, bottom: 10, left: 0, right: 200, height: 110, width: 200 } },
    { id: 2, rect: { top: 200, bottom: 260, left: 0, right: 200, height: 60, width: 200 } },
  ];
  expect(
    visibleReceiptIds(
      items,
      { top: 100, bottom: 500, left: 0, right: 390 },
      { innerHeight: 600, innerWidth: 390 },
      new Set([1, 2]),
    ),
  ).toEqual([2]);
  const doc = (visibilityState: string, dialog: boolean, focus: boolean) => ({
    visibilityState,
    querySelector: () => (dialog ? {} : null),
    hasFocus: () => focus,
  });
  expect(canMarkRead(doc('hidden', false, true))).toBe(false);
  expect(canMarkRead(doc('visible', true, true))).toBe(false);
  expect(canMarkRead(doc('visible', false, false))).toBe(false);
  expect(canMarkRead(doc('visible', false, true))).toBe(true);
});
