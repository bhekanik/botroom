import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Bot } from '@/data';

const AIM_MS = 1500;
type HeldRow = { id: string; pinned: boolean };
const rowOf = (bot: Bot): HeldRow => ({ id: bot.id, pinned: !!bot.roster?.pinned });

export function useRosterHold(incoming: readonly Bot[], context: string | null | undefined) {
  const [held, setHeld] = useState<readonly HeldRow[] | null>(null);
  const pressing = useRef(false),
    menu = useRef(false),
    aiming = useRef<ReturnType<typeof setTimeout>>(undefined);
  const current = new Map(incoming.map((bot) => [bot.id, bot]));
  const heldIds = new Set(held?.map((row) => row.id));
  const bots = held
    ? [
        ...held.flatMap((row) => (current.has(row.id) ? [current.get(row.id)!] : [])),
        ...incoming.filter((bot) => !heldIds.has(bot.id)),
      ]
    : [...incoming];
  const pinned = new Set(
    (held ?? bots.map(rowOf)).filter((row) => row.pinned).map((row) => row.id),
  );
  const hold = () => setHeld((before) => before ?? bots.map(rowOf));
  const release = () => {
    if (!pressing.current && !menu.current && aiming.current === undefined) setHeld(null);
  };
  const drop = () => {
    clearTimeout(aiming.current);
    aiming.current = undefined;
  };
  const endPress = () => {
    pressing.current = false;
    release();
  };
  const holding = held !== null;
  useEffect(() => {
    if (!holding) return;
    const end = () => {
      pressing.current = false;
      if (!menu.current && aiming.current === undefined) setHeld(null);
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, [holding]);
  useEffect(() => {
    menu.current = false;
    pressing.current = false;
    drop();
    setHeld(null);
    return drop;
  }, [context]);
  return {
    bots,
    pinned,
    menuChange: (open: boolean) => {
      menu.current = open;
      if (open) hold();
      else release();
    },
    listProps: {
      onPointerMove: (event: PointerEvent) => {
        if (event.pointerType !== 'mouse') return;
        hold();
        drop();
        aiming.current = setTimeout(() => {
          aiming.current = undefined;
          release();
        }, AIM_MS);
      },
      onPointerLeave: () => {
        drop();
        release();
      },
      onPointerDown: () => {
        pressing.current = true;
        hold();
      },
      onPointerUp: endPress,
      onPointerCancel: endPress,
      onLostPointerCapture: endPress,
    },
  };
}
