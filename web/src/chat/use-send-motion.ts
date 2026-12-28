import { useLayoutEffect, useRef, type RefObject } from 'react';
import { prefersReducedMotion } from '@/decision-cards';

type Message = { id: number | string; saved?: string; accepted: boolean };
type Entrance = { motion: Animation; height: number };
const empty: ReadonlyMap<string, number> = new Map();

function enter(target: HTMLElement, list: HTMLElement) {
  if (prefersReducedMotion()) {
    return target.animate([{ opacity: 0 }, { opacity: 1 }], {
      id: 'rise-in',
      duration: 80,
      easing: 'linear',
    });
  }
  const bubble = target.firstElementChild ?? target;
  const space =
    list.scrollHeight > list.clientHeight + 1
      ? 0
      : list.getBoundingClientRect().bottom - bubble.getBoundingClientRect().bottom;
  const distance = Math.max(8, space);
  return target.animate(
    [
      { opacity: 0, transform: 'translateY(' + distance + 'px)' },
      ...(distance > 8 ? [{ opacity: 1, offset: 0.24 }] : []),
      { opacity: 1, transform: 'none' },
    ],
    {
      id: 'rise-in',
      duration: Math.min(280, 160 + (distance - 8) / 4),
      easing: distance > 8 ? 'cubic-bezier(0.22, 0.62, 0.26, 1)' : 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    },
  );
}

export function useSendMotion(scroller: RefObject<HTMLElement | null>, messages: Message[]) {
  const running = useRef<Map<Message['id'], Entrance> | null>(null);
  const lastSaved = useRef(empty);
  let measured: Map<string, number> | undefined;
  for (const { id, saved } of messages) {
    if (!saved) continue;
    const height = running.current?.get(id)?.height;
    if (!height) continue;
    measured ??= new Map();
    measured.set(saved, height);
  }
  const sentHeights = measured ?? lastSaved.current;
  useLayoutEffect(() => {
    lastSaved.current = sentHeights;
    const list = scroller.current;
    if (!list || !messages.length) {
      running.current = null;
      return;
    }
    const pending = new Map<Message['id'], Entrance>();
    for (const { id, saved, accepted } of messages) {
      const entry = running.current?.get(id);
      const effect = entry?.motion.effect;
      if (entry && !saved) {
        pending.set(id, entry);
        if (effect instanceof KeyframeEffect && effect.target?.isConnected) continue;
      }
      if (!entry && (accepted || saved)) continue;
      const selector = saved ? '[data-sent-message]' : '[data-pending-message]';
      const target = [...list.querySelectorAll<HTMLElement>(selector)].find((row) =>
        saved ? row.dataset.sentMessage === saved : row.dataset.pendingMessage === String(id),
      );
      if (!target?.animate) continue;
      if (effect instanceof KeyframeEffect && effect.target !== target) effect.target = target;
      if (!saved)
        pending.set(id, {
          height: target.offsetHeight,
          motion: entry?.motion ?? enter(target, list),
        });
    }
    running.current = pending;
  }, [scroller, messages, sentHeights]);
  return sentHeights;
}
