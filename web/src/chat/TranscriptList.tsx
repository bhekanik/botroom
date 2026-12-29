import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { prefersReducedMotion } from '@/decision-cards';
import { LAYER_SELECTOR } from '@/shortcuts';
import type { Row } from '@/transcript';
import { keepPlace } from './keep-place';
import { messageIntent, moveTo } from './message-nav';

const OVERSCAN = 8;
const FRESH_ROWS = 3;

export type TranscriptHandle = {
  has: (key: string) => boolean;
  bounds: (key: string, rowIndex?: number) => { start: number; end: number } | null;
  scrollToKey: (key: string, align: 'start' | 'center' | 'end', inset?: number) => boolean;
};

function estimate(row: Row): number {
  switch (row.kind) {
    case 'day':
      return 44;
    case 'new-messages':
      return 36;
    case 'user':
    case 'queued-user':
      return 56 + Math.floor(row.text.length / 60) * 24;
    case 'live':
      return 56 + Math.floor(row.text.length / 80) * 26 + (row.text.split('\n').length - 1) * 12;
    case 'bot':
      return (
        56 +
        Math.floor(row.text.length / 80) * 26 +
        (row.text.split('\n').length - 1) * 12 +
        (row.media ? Object.keys(row.media).length * 300 : 0)
      );
    case 'failure':
      return 72;
    case 'stopped':
      return 28;
    case 'work':
      return row.working ? 44 + row.detail.steps.length * 28 : 44;
    case 'bot-talk':
    case 'helper-asked':
      return 36;
    case 'recent-work':
      return 40;
    case 'goals':
      return row.goals.ended ? 40 : 52 + row.goals.items.length * 28;
    case 'html':
      return 56 + (row.height ?? 160);
    case 'page':
      return 56;
    case 'notification':
      return 40;
    case 'goal-notice':
      return 40;
    default:
      return 120;
  }
}

const rowKeyOf = (node: Element) =>
  node.closest<HTMLElement>('[data-row-key]')?.dataset.rowKey ?? null;
const focusVisible = (node: HTMLElement) => {
  try {
    return node.matches(':focus-visible');
  } catch {
    return true;
  }
};
const CONTROLS = 'button, a[href]';
const isMessageRow = (row: Row | undefined) => row?.kind === 'user' || row?.kind === 'bot';

function revealActivity(
  before: Row[],
  rows: Row[],
  list: HTMLElement | null,
  view: HTMLElement | null,
) {
  if (!list || !view || !before.length || rows.length !== before.length + 1) return;
  const index = rows.findIndex((row, i) => row.key !== before[i]?.key);
  const added = rows[index];
  if (index < 1 || (added?.kind !== 'bot-talk' && added?.kind !== 'helper-asked')) return;
  const item = list.querySelector<HTMLElement>(`[data-index="${index}"]`);
  if (!item?.animate) return;
  if (prefersReducedMotion()) {
    item.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 80 });
    return;
  }
  const timing = { duration: 160, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
  item.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], timing);
  if (!item.nextElementSibling || before.at(-1)?.key !== rows.at(-1)?.key) return;
  const gap = Math.max(0, view.scrollHeight - view.clientHeight - view.scrollTop);
  const height = item.offsetHeight;
  if (gap > height + 1) return;
  let shift = gap;
  for (const sibling of list.children) {
    if (sibling === item) shift -= height;
    else if (Math.abs(shift) >= 1)
      sibling.animate([{ translate: '0 ' + shift + 'px' }, { translate: '0 0' }], timing);
  }
}

const TranscriptEntry = memo(function TranscriptEntry({
  initialArrival,
  row,
  render,
  marginTop,
  ...props
}: ComponentProps<'div'> & {
  initialArrival: boolean;
  row: Row;
  render: Props['render'];
  marginTop: number;
}) {
  const [history] = useState(() => !initialArrival);
  return (
    <div
      data-history={history || undefined}
      data-row-key={row.key}
      style={{ position: 'relative', display: 'flow-root', marginTop }}
      {...props}
    >
      {render(row)}
    </div>
  );
});

type Props = {
  rows: Row[];
  sentHeights?: ReadonlyMap<string, number>;
  streaming?: boolean;
  restoreReadingLine?: () => void;
  scroller: RefObject<HTMLDivElement | null>;
  render: (row: Row) => ReactNode;
};

export const TranscriptList = memo(
  forwardRef<TranscriptHandle, Props>(function TranscriptList(
    { rows, scroller, render, sentHeights, streaming = false, restoreReadingLine },
    handle,
  ) {
    const list = useRef<HTMLDivElement>(null);
    const [margin, setMargin] = useState(0);
    const mounted = useRef(false);
    const placed = useRef<{ key: string; index: number; offset: number; screenTop: number } | null>(
      null,
    );

    const focused = useRef<string | null>(null);
    const rowsRef = useRef(rows);
    useLayoutEffect(() => {
      revealActivity(rowsRef.current, rows, list.current, scroller.current);
      rowsRef.current = rows;
    }, [rows, scroller]);
    const rangeExtractor = useCallback(
      (range: Range) => {
        const indexes = defaultRangeExtractor(range);
        const at =
          focused.current === null ? -1 : rows.findIndex((row) => row.key === focused.current);
        if (at < 0 || indexes.includes(at)) return indexes;
        return [...indexes, at].sort((a, b) => a - b);
      },
      [rows],
    );
    const stopHolding = useRef<() => void>(undefined);
    useEffect(() => () => stopHolding.current?.(), []);

    const stop = useRef<string | null>(null);
    const pending = useRef<{ key: string; until: number } | null>(null);
    const lastStopSignature = useRef<string>('');
    const hadLive = useRef(false);
    const prevShape = useRef<{ count: number; firstKey: string | null }>({
      count: 0,
      firstKey: null,
    });
    const messageNode = (key: string) =>
      list.current?.querySelector<HTMLElement>(
        `[data-row-key="${CSS.escape(key)}"] [data-message]`,
      ) ?? null;
    const syncStops = useCallback(() => {
      const nodes = [...(list.current?.querySelectorAll<HTMLElement>('[data-message]') ?? [])];
      const current = nodes.find((node) => rowKeyOf(node) === stop.current) ?? nodes.at(-1);
      for (const node of nodes) {
        const mine = node === current;
        if (node.getAttribute('tabindex') !== (mine ? '0' : '-1'))
          node.setAttribute('tabindex', mine ? '0' : '-1');
        for (const control of node.querySelectorAll<HTMLElement>(CONTROLS)) {
          if (mine && control.dataset.roved) {
            control.removeAttribute('tabindex');
            delete control.dataset.roved;
          } else if (!mine && control.getAttribute('tabindex') !== '-1') {
            control.setAttribute('tabindex', '-1');
            control.dataset.roved = '1';
          }
        }
      }
    }, []);

    const virtual = useVirtualizer({
      rangeExtractor,
      count: rows.length,
      getScrollElement: () => scroller.current,
      initialOffset: (instance) => instance.getTotalSize(),
      useAnimationFrameWithResizeObserver: true,
      estimateSize: (index) => sentHeights?.get(rows[index]!.key) ?? estimate(rows[index]!),
      getItemKey: (index) => rows[index]?.key ?? index,
      overscan: OVERSCAN,
      scrollMargin: margin,
    });

    useLayoutEffect(() => {
      const firstKey = rows[0]?.key ?? null;
      const lastKind = rows.at(-1)?.kind;
      const tailLiveOnly =
        mounted.current &&
        lastKind === 'live' &&
        prevShape.current.count === rows.length &&
        prevShape.current.firstKey === firstKey &&
        !pending.current;
      prevShape.current = { count: rows.length, firstKey };
      hadLive.current = streaming || lastKind === 'live';
      if (tailLiveOnly) return;
      const top = list.current?.offsetTop ?? 0;
      if (top !== margin) setMargin(top);
      const element = scroller.current;
      if (!element) return;
      const was = placed.current;
      const index = was ? rows.findIndex((row) => row.key === was.key) : -1;
      if (was && index >= 0 && index !== was.index) {
        const start = virtual.measurementsCache[index]?.start;
        if (start !== undefined) element.scrollTop = start - margin + top - was.offset;
        stopHolding.current?.();
        stopHolding.current = keepPlace({
          element,
          screenTop: was.screenTop,
          find: () =>
            list.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(was.key)}"]`),
          estimate: () => {
            const at = rowsRef.current.findIndex((row) => row.key === was.key);
            const start = at >= 0 ? virtual.measurementsCache[at]?.start : undefined;
            return start === undefined
              ? undefined
              : start -
                  (virtual.options.scrollMargin ?? 0) +
                  (list.current?.offsetTop ?? 0) -
                  was.offset;
          },
        });
      }
      restoreReadingLine?.();
      const top0 = element.scrollTop;
      const visible = virtual
        .getVirtualItems()
        .find((item) => item.end > top0 && rows[item.index]?.kind !== 'day');
      const node = visible
        ? list.current?.querySelector<HTMLElement>(`[data-index="${visible.index}"]`)
        : null;
      placed.current =
        visible && node && rows[visible.index]
          ? {
              key: rows[visible.index]!.key,
              index: visible.index,
              offset: visible.start - margin + top - element.scrollTop,
              screenTop: node.getBoundingClientRect().top - element.getBoundingClientRect().top,
            }
          : null;
      mounted.current = rows.length > 0;
      const virtualItems = virtual.getVirtualItems();
      const signature = virtualItems
        .map((item) => rows[item.index]?.key ?? String(item.index))
        .join('|');
      if (signature !== lastStopSignature.current) {
        lastStopSignature.current = signature;
        syncStops();
      }
      const want = pending.current;
      if (want) {
        const node = messageNode(want.key);
        if (node) {
          pending.current = null;
          node.focus();
        } else if (performance.now() > want.until) pending.current = null;
      }
    });

    useEffect(() => {
      const node = list.current;
      if (!node) return;
      const observer = new MutationObserver(syncStops);
      observer.observe(node, { childList: true });
      return () => observer.disconnect();
    }, [syncStops]);

    const goTo = (index: number) => {
      const key = rows[index]?.key;
      if (!key) return;
      stop.current = key;
      const node = messageNode(key);
      if (node) {
        syncStops();
        node.focus();
        return;
      }
      pending.current = { key, until: performance.now() + 1500 };
      virtual.scrollToIndex(index, { align: 'auto' });
    };

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      const message = target.closest<HTMLElement>('[data-message]');
      if (!message || target.closest(LAYER_SELECTOR + ', [role="listbox"]')) return;
      const onMessage = target === message;
      if (onMessage && !focusVisible(message)) return;
      const intent = messageIntent(event.nativeEvent, onMessage);
      if (!intent) return;
      if (intent.type === 'composer') {
        const field = document.getElementById('composer-message');
        if (field) {
          event.preventDefault();
          field.focus();
        }
        return;
      }
      if (intent.type === 'action') {
        const button = message.querySelector<HTMLButtonElement>(
          `[data-message-action="${intent.id}"]`,
        );
        if (!button || button.disabled || button.getAttribute('aria-busy') === 'true') return;
        event.preventDefault();
        button.click();
        return;
      }
      const indexes = rows.flatMap((row, index) => (isMessageRow(row) ? [index] : []));
      const here = indexes.indexOf(rows.findIndex((row) => row.key === rowKeyOf(message)));
      const to = moveTo(intent.to, here, indexes.length);
      event.preventDefault();
      if (to >= 0) goTo(indexes[to]!);
    };

    useImperativeHandle(
      handle,
      () => ({
        has: (key) => rows.some((row) => row.key === key),
        bounds: (key, rowIndex) => {
          const index =
            rowIndex !== undefined && rows[rowIndex]?.key === key
              ? rowIndex
              : rows.findIndex((row) => row.key === key);
          const item = virtual.measurementsCache[index];
          return item ? { start: item.start, end: item.end } : null;
        },
        scrollToKey: (key, align, inset = 0) => {
          const element = scroller.current;
          const index = rows.findIndex((row) => row.key === key);
          const item = index < 0 ? undefined : virtual.measurementsCache[index];
          if (!element || !item) return false;
          element.scrollTop =
            align === 'start'
              ? item.start - inset
              : align === 'center'
                ? item.start + item.size / 2 - element.clientHeight / 2
                : item.end - element.clientHeight;
          return true;
        },
      }),
      [rows, virtual, scroller],
    );

    const previous = rowsRef.current.at(-1)?.key;
    const after =
      previous && previous !== rows.at(-1)?.key
        ? rows.findLastIndex((row) => row.key === previous)
        : -1;
    const items = virtual.getVirtualItems();
    const atEnd = items.at(-1)?.index === rows.length - 1;
    return (
      <div
        ref={list}
        style={{
          height: atEnd ? undefined : virtual.getTotalSize(),
          position: 'relative',
          display: 'flow-root',
        }}
        aria-live="off"
        onKeyDownCapture={onKeyDown}
        onFocus={(event) => {
          focused.current = rowKeyOf(event.target);
          if (event.target.closest('[data-message]')) {
            stop.current = focused.current;
            syncStops();
          }
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) focused.current = null;
        }}
      >
        {items.map((item, index) => {
          const row = rows[item.index];
          if (!row) return null;
          const arriving =
            after >= 0 &&
            item.index > after &&
            item.index >= rows.length - FRESH_ROWS &&
            row.kind !== 'user' &&
            row.kind !== 'queued-user' &&
            !(hadLive.current && row.kind === 'bot');
          return (
            <TranscriptEntry
              initialArrival={arriving}
              key={item.key}
              data-index={item.index}
              ref={virtual.measureElement}
              row={row}
              render={render}
              marginTop={item.start - (items[index - 1]?.end ?? margin)}
            />
          );
        })}
      </div>
    );
  }),
);
