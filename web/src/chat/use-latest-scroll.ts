import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { composerMotion } from '@/components';
import { prefersReducedMotion } from '@/decision-cards';
import { returnTiming } from './return-send';
import { useSettleTimers } from './use-settle-timers';

export function scrollTranscript(element: HTMLElement, top: number, smooth = false) {
  if (!element.scrollTo) element.scrollTop = top;
  else element.scrollTo({ top, behavior: smooth ? 'smooth' : 'instant' });
}

function followExpansion(view: HTMLElement, shift: number, source?: Animation) {
  if (prefersReducedMotion() || !view.animate) return;
  const open = shift > 0;
  const effect = source?.effect?.getTiming() ?? composerMotion(open);
  const reversing = open === (effect.direction === 'reverse');
  const timing: KeyframeAnimationOptions = {
    ...effect,
    fill: reversing ? 'forwards' : 'backwards',
    composite: 'add',
  };
  const inset = open
    ? { paddingTop: shift + 'px', marginBottom: -shift + 'px' }
    : { marginTop: shift + 'px', paddingBottom: -shift + 'px' };
  const flat = open
    ? { paddingTop: '0px', marginBottom: '0px' }
    : { marginTop: '0px', paddingBottom: '0px' };
  const layer = view.animate(open ? [inset, flat] : [flat, inset], timing);
  if (source?.startTime != null) {
    layer.playbackRate = source.playbackRate;
    layer.startTime = source.startTime;
    if (layer.playbackRate < 0 !== reversing) layer.reverse();
  }
  return layer;
}

function moveTranscript(body: Element, shift: number, returning: boolean) {
  const hold = prefersReducedMotion();
  if (hold && !returning) return;
  const start = { translate: '0 ' + shift + 'px' };
  const timing = hold
    ? { duration: 80 }
    : returning
      ? returnTiming
      : { duration: 160, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
  for (const row of body.children) {
    row.animate?.([start, hold ? start : { translate: '0 0' }], {
      ...timing,
      composite: 'add',
    });
  }
}

function visibleLine(row: Element, y: number) {
  const text = row.querySelector('[data-message-body]') ?? row;
  const x = text.getBoundingClientRect().left + 20;
  const caret = document.caretPositionFromPoint?.(x, y);
  const line = caret ? new Range() : document.caretRangeFromPoint?.(x, y);
  if (line && caret) line.setStart(caret.offsetNode, caret.offset);
  if (line?.startContainer instanceof Text && row.contains(line.startContainer)) return line;
}

function firstVisible(view: HTMLElement) {
  const { top, bottom } = view.getBoundingClientRect();
  const header =
    view.closest('main')?.querySelector('header')?.getBoundingClientRect().bottom ?? top;
  const start = Math.max(header, top);
  for (const row of view.querySelectorAll('[data-index][data-row-key], [data-group-entry]')) {
    const bounds = row.getBoundingClientRect();
    if (bounds.top >= bottom) break;
    if (bounds.top >= start) return { row, offset: bounds.top - top };
    if (bounds.bottom >= bottom) {
      const line = visibleLine(row, start + 16);
      const rect = line?.getBoundingClientRect();
      if (rect?.height) return { row, line, offset: rect.top - top };
      return { row, offset: bounds.top - top };
    }
  }
}

export function useLatestScroll(
  scroller: RefObject<HTMLDivElement | null>,
  scope: string | null | undefined,
  threshold: number,
) {
  const nearBottom = useRef(true);
  const following = useRef(false);
  const reading = useRef<ReturnType<typeof firstVisible>>(undefined);
  const scrollTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const resizeFrame = useRef(0);
  const measured = useRef<{ width: number; bottom: number } | null>(null);
  const [showLatest, setShowLatest] = useState(false);
  const settle = useSettleTimers(scope);
  const holdRow = useCallback(() => {
    const view = scroller.current;
    const anchor = reading.current;
    if (!view || !anchor?.row.isConnected || nearBottom.current) return;
    const bounds = (anchor.line ?? anchor.row).getBoundingClientRect();
    if (!bounds.height) return;
    const offset = bounds.top - view.getBoundingClientRect().top;
    const delta = offset - anchor.offset;
    if (Math.abs(delta) >= 1) view.scrollTop += delta;
  }, [scroller]);
  const restoreReadingLine = useCallback(() => {
    if (resizeFrame.current) holdRow();
  }, [holdRow]);
  useLayoutEffect(() => {
    const view = scroller.current;
    const body = view?.firstElementChild;
    if (!view || !body || !globalThis.ResizeObserver) return;
    const measure = () => {
      const pending = body.querySelectorAll<HTMLElement>('[data-pending-message]');
      const style = getComputedStyle(view);
      const extraRoom =
        (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.paddingTop) || 0);
      return {
        height: view.clientHeight - extraRoom,
        width: view.clientWidth,
        bottom: view.scrollHeight - view.clientHeight,
        sending: pending[pending.length - 1]?.dataset.pendingMessage,
      };
    };
    let last = measure();
    measured.current = last;
    const motions = new WeakMap<HTMLElement, Animation>();
    const resize = (slot?: HTMLElement) => {
      if (slot) {
        motions.get(slot)?.cancel();
        motions.delete(slot);
      }
      const old = last;
      last = measure();
      measured.current = last;
      if (!nearBottom.current && reading.current) {
        holdRow();
        cancelAnimationFrame(resizeFrame.current);
        resizeFrame.current = requestAnimationFrame(() => {
          holdRow();
          resizeFrame.current = requestAnimationFrame(() => {
            resizeFrame.current = 0;
          });
        });
      }
      if (!nearBottom.current) return;
      const change = old.height - last.height;
      const shift = last.bottom - old.bottom;
      const composer =
        Math.abs(shift) <= Math.abs(change) + 1 && Math.sign(change) === Math.sign(shift);
      if (following.current) {
        if (!composer || Math.abs(shift) <= 1 || old.bottom - view.scrollTop > 1) return;
        following.current = false;
      }
      const sent = last.sending && last.sending !== old.sending;
      if (last.bottom !== view.scrollTop) scrollTranscript(view, view.scrollHeight);
      if (old.width !== last.width) {
        cancelAnimationFrame(resizeFrame.current);
        resizeFrame.current = requestAnimationFrame(() => {
          resizeFrame.current = 0;
          if (nearBottom.current && !following.current && last.bottom - view.scrollTop > 1)
            scrollTranscript(view, view.scrollHeight);
        });
        return;
      }
      if (Math.abs(shift) <= 1) return;
      const returning =
        shift < 0 && !!old.sending && !!view.querySelector(':scope > [data-returning]');
      if (composer && !returning) {
        const layer = followExpansion(view, shift, slot?.getAnimations?.()[0]);
        if (slot && layer) motions.set(slot, layer);
      } else if ((returning || (sent && shift > 0)) && Math.abs(shift) <= last.height) {
        moveTranscript(body, shift, returning);
      }
    };
    const observer = new ResizeObserver(() => resize());
    observer.observe(view);
    observer.observe(body);
    const expansions = new MutationObserver((changes) => {
      for (const change of changes) {
        if (view.contains(change.target)) continue;
        if (
          change.target instanceof HTMLElement &&
          change.target.hasAttribute('data-expansion') &&
          change.type === 'attributes'
        ) {
          return resize(change.target);
        }
        for (const node of change.addedNodes) {
          if (
            node instanceof HTMLElement &&
            node.hasAttribute('data-composer-expansion') &&
            node.firstElementChild instanceof HTMLElement
          ) {
            return resize(node.firstElementChild);
          }
        }
      }
    });
    if (view.parentElement) {
      expansions.observe(view.parentElement, {
        childList: true,
        subtree: true,
        attributeFilter: ['inert'],
      });
    }
    return () => {
      expansions.disconnect();
      observer.disconnect();
      clearTimeout(scrollTimer.current);
      if (resizeFrame.current) cancelAnimationFrame(resizeFrame.current);
      resizeFrame.current = 0;
      reading.current = undefined;
      measured.current = null;
      for (const layer of view.querySelectorAll(':scope > [data-returning]')) layer.remove();
    };
  }, [scope, scroller, holdRow]);
  const remember = () => {
    const el = scroller.current;
    if (!el || nearBottom.current || resizeFrame.current) return;
    if (
      measured.current?.width !== el.clientWidth ||
      measured.current.bottom !== el.scrollHeight - el.clientHeight
    )
      return;
    reading.current = firstVisible(el);
  };
  const trackScroll = () => {
    const el = scroller.current;
    if (!el || (measured.current && measured.current.width !== el.clientWidth)) return;
    if (nearBottom.current && resizeFrame.current && !following.current) return;
    const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
    if (gap <= 1) following.current = false;
    nearBottom.current = following.current || gap < threshold;
    clearTimeout(scrollTimer.current);
    if (!nearBottom.current && !resizeFrame.current) scrollTimer.current = setTimeout(remember, 64);
    setShowLatest(!nearBottom.current);
  };
  const settleAtBottom = (el: HTMLElement) => {
    settle.stop();
    settle.start(() => {
      if (el === scroller.current) scrollTranscript(el, el.scrollHeight);
    });
  };
  const jumpToLatest = () => {
    const el = scroller.current;
    if (!el) return;
    settle.stop();
    nearBottom.current = true;
    reading.current = undefined;
    following.current = true;
    el.focus({ preventScroll: true });
    setShowLatest(false);
    const reduced = prefersReducedMotion();
    scrollTranscript(el, el.scrollHeight, !reduced);
    if (reduced) settleAtBottom(el);
  };
  const finishScroll = () => {
    const el = scroller.current;
    if (!el || (measured.current && measured.current.width !== el.clientWidth)) return;
    clearTimeout(scrollTimer.current);
    if (!following.current) return remember();
    following.current = false;
    scrollTranscript(el, el.scrollHeight);
    trackScroll();
  };
  const interrupt = () => {
    clearTimeout(scrollTimer.current);
    cancelAnimationFrame(resizeFrame.current);
    resizeFrame.current = 0;
    reading.current = undefined;
    settle.stop();
    if (following.current) {
      following.current = false;
      const element = scroller.current;
      if (element) scrollTranscript(element, element.scrollTop);
      trackScroll();
    }
  };
  return {
    nearBottom,
    following,
    showLatest,
    setShowLatest,
    trackScroll,
    restoreReadingLine,
    finishScroll,
    jumpToLatest,
    interrupt,
    settle,
  };
}
