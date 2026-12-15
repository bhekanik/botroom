export type Box = {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width?: number;
  height?: number;
};

export function visibleReceiptIds(
  items: { id: number; rect: Box }[],
  viewport: Box,
  win: { innerHeight: number; innerWidth: number },
  unread: ReadonlySet<number>,
): number[] {
  return items
    .filter(({ id, rect }) => {
      const height = rect.height ?? rect.bottom - rect.top;
      const width = rect.width ?? rect.right - rect.left;
      return (
        unread.has(id) &&
        Math.min(rect.bottom, viewport.bottom, win.innerHeight) -
          Math.max(rect.top, viewport.top, 0) >=
          Math.min(48, height) &&
        Math.min(rect.right, viewport.right, win.innerWidth) >
          Math.max(rect.left, viewport.left, 0) &&
        width > 0
      );
    })
    .map((item) => item.id)
    .slice(0, 100);
}

export function canMarkRead(doc: {
  visibilityState: string;
  hasFocus?: () => boolean;
  querySelector: (s: string) => unknown;
}): boolean {
  if (doc.visibilityState !== 'visible') return false;
  if (doc.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]')) return false;
  if (typeof doc.hasFocus === 'function' && !doc.hasFocus()) return false;
  return true;
}
