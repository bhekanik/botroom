import { useEffect, useRef, type FocusEvent, type KeyboardEvent, type RefObject } from 'react';

type Options = {
  secondary?: string;
};

function rovingTarget(
  keys: { key: string; modifiers: boolean },
  items: readonly HTMLElement[],
  from: number,
): HTMLElement | undefined {
  if (keys.modifiers || !items.length) return undefined;
  switch (keys.key) {
    case 'ArrowDown':
      return items[Math.min(items.length - 1, from + 1)];
    case 'ArrowUp':
      return items[Math.max(0, from - 1)];
    case 'Home':
      return items[0];
    case 'End':
      return items.at(-1);
    default:
      return undefined;
  }
}

export function useRovingList(
  container: RefObject<HTMLElement | null>,
  itemSelector: string,
  options: Options = {},
) {
  const last = useRef<HTMLElement | null>(null);
  const index = useRef(0);
  const inside = useRef(false);
  const { secondary } = options;

  const items = () => [...(container.current?.querySelectorAll<HTMLElement>(itemSelector) ?? [])];
  const sync = () => {
    const rows = items();
    const active =
      rows.find((row) => row === last.current) ??
      rows.findLast((row) => row.getAttribute('aria-current')) ??
      rows[0];
    if (
      inside.current &&
      last.current &&
      !last.current.isConnected &&
      (!document.activeElement || document.activeElement === document.body) &&
      rows.length
    ) {
      const next = rows[Math.min(index.current, rows.length - 1)]!;
      last.current = next;
      next.focus();
    }
    for (const row of rows) {
      const want = row === active ? '0' : '-1';
      if (row.getAttribute('tabindex') !== want) row.setAttribute('tabindex', want);
    }
    if (secondary)
      for (const control of container.current?.querySelectorAll<HTMLElement>(secondary) ?? [])
        if (control.getAttribute('tabindex') !== '-1') control.setAttribute('tabindex', '-1');
  };

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    sync();
    const outside = (event: globalThis.FocusEvent) => {
      if (!node.contains(event.target as Node)) inside.current = false;
    };
    document.addEventListener('focusin', outside);
    const observer = new MutationObserver((records) => {
      if (records.some((record) => record.type === 'attributes') && last.current?.isConnected)
        last.current = null;
      sync();
    });
    observer.observe(node, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-current'],
    });
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', outside);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sync reads refs and the two strings only
  }, [itemSelector, secondary]);

  return {
    onFocus(event: FocusEvent<HTMLElement>) {
      const target = event.target as HTMLElement;
      inside.current = true;
      if (target.matches(itemSelector)) {
        last.current = target;
        index.current = items().indexOf(target);
        sync();
      }
    },
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      const target = event.target as HTMLElement;
      const modifiers = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
      if (secondary && !modifiers && target.matches(secondary) && event.key === 'ArrowLeft') {
        const row = target
          .closest('li, [role="listitem"]')
          ?.querySelector<HTMLElement>(itemSelector);
        if (row) {
          event.preventDefault();
          row.focus();
        }
        return;
      }
      if (!target.matches(itemSelector)) return;
      if (secondary && !modifiers && event.key === 'ArrowRight') {
        const control = target
          .closest('li, [role="listitem"]')
          ?.querySelector<HTMLElement>(secondary);
        if (control) {
          event.preventDefault();
          control.focus();
        }
        return;
      }
      const rows = items();
      const next = rovingTarget({ key: event.key, modifiers }, rows, rows.indexOf(target));
      if (next) {
        event.preventDefault();
        next.focus();
      }
    },
  };
}
