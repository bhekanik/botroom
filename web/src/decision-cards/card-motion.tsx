import {
  useCallback,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  CardSpaceContext,
  prefersReducedMotion,
  SETTLE_MS,
  type CardSpace,
} from './card-motion-state';

const ARRIVE_MS = 160;
const EASE = 'cubic-bezier(.2, .8, .2, 1)';

function readClipPercent(
  row: HTMLElement,
  anim: Animation,
  startedAt: number,
  duration: number,
  startPct: number,
): number {
  let computed = 0;
  if (row.isConnected && typeof getComputedStyle === 'function') {
    const raw = getComputedStyle(row).clipPath;
    const pct = /^inset\([^,)]+?\s+[^,)]+?\s+([\d.]+)%/i.exec(raw);
    if (pct) computed = Number(pct[1]);
    else {
      const px = /^inset\([^,)]+?\s+[^,)]+?\s+([\d.]+)px/i.exec(raw);
      const height = row.getBoundingClientRect().height;
      if (px && height > 0) computed = (Number(px[1]) / height) * 100;
    }
  }
  const current = Number(anim.currentTime ?? 0);
  const elapsed = current > 0 ? current : Math.max(0, performance.now() - startedAt);
  const linear = duration > 0 ? startPct + (100 - startPct) * Math.min(1, elapsed / duration) : 100;
  return Math.min(100, Math.max(startPct, computed, linear));
}

function moveFollowingRows(box: HTMLElement, offset: number, duration: number): Animation[] {
  const transcript = box.closest('#transcript');
  if (!transcript || Math.abs(offset) < 1) return [];

  const moves: Animation[] = [];
  for (let row: Element | null = box; row && row !== transcript; row = row.parentElement) {
    for (let next = row.nextElementSibling; next; next = next.nextElementSibling) {
      moves.push(
        next.animate([{ translate: `0 ${offset}px` }, { translate: '0 0' }], {
          duration,
          easing: EASE,
          composite: 'add',
        }),
      );
    }
  }
  return moves;
}

export function CardMotion({
  exitStartedAt,
  exitClipPct = 0,
  onSettleStart,
  onExitClip,
  fresh,
  follow,
  onExit,
  children,
}: {
  exitStartedAt?: number;
  exitClipPct?: number;
  onSettleStart?: (startedAt: number) => void;
  onExitClip?: (readClip: () => number) => void;
  fresh: boolean;
  follow: (since: number) => void;
  onExit?: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const moves = useRef<Animation[]>([]);
  const settling = useRef<Animation | null>(null);
  const stopMotion = useCallback(() => {
    for (const move of moves.current) if (move.playState !== 'finished') move.cancel();
    moves.current = [];
    settling.current = null;
  }, []);

  const onArrival = useEffectEvent(() => {
    const el = box.current;
    if (!fresh || !el || typeof el.animate !== 'function' || prefersReducedMotion()) return;
    const size = el.getBoundingClientRect().height;
    if (size < 1) return;
    const startedAt = performance.now();
    moves.current = moveFollowingRows(el, -size, ARRIVE_MS);
    moves.current.push(
      el.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(-8px)' }], {
        duration: ARRIVE_MS,
        easing: EASE,
      }),
    );
    const keepFollowing = () => follow(startedAt);
    keepFollowing();
    if (typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(keepFollowing);
    resize.observe(el);
    const timer = setTimeout(() => resize.disconnect(), ARRIVE_MS);
    return () => {
      clearTimeout(timer);
      resize.disconnect();
    };
  });

  useLayoutEffect(() => {
    const stopFollowing = onArrival();
    return () => {
      stopFollowing?.();
      stopMotion();
    };
  }, [stopMotion]);

  const exited = useEffectEvent(() => onExit?.());
  const registerExitClip = useEffectEvent((readClip: () => number) => onExitClip?.(readClip));
  const exiting = !!onExit;
  const startClip = Math.min(100, Math.max(0, exitClipPct));
  useLayoutEffect(() => {
    if (!exiting) return;
    let active = true;
    let exitMoves: Animation[] = [];
    queueMicrotask(() => {
      if (!active) return;
      const el = box.current;
      const row = content.current;
      const receipt = settling.current;
      const remaining = receipt
        ? SETTLE_MS - Number(receipt.currentTime ?? 0)
        : exitStartedAt !== undefined
          ? SETTLE_MS - (performance.now() - exitStartedAt)
          : SETTLE_MS;
      if (
        !el ||
        !row ||
        typeof row.animate !== 'function' ||
        remaining <= 0 ||
        startClip >= 100 ||
        prefersReducedMotion()
      ) {
        exited();
        return;
      }
      const remainingHeight = row.getBoundingClientRect().height * (1 - startClip / 100);
      exitMoves = moveFollowingRows(el, remainingHeight, remaining);
      const fromClip = startClip > 0 ? `inset(0 0 ${startClip}% 0)` : 'inset(0)';
      const clipAnim = row.animate([{ clipPath: fromClip }, { clipPath: 'inset(0 0 100% 0)' }], {
        duration: remaining,
        easing: EASE,
        fill: 'forwards',
      });
      exitMoves.push(clipAnim);
      const exitAt = performance.now();
      registerExitClip(() => readClipPercent(row, clipAnim, exitAt, remaining, startClip));
      const finish = () => {
        if (active) exited();
      };
      const running = receipt ? [receipt, ...exitMoves] : exitMoves;
      void Promise.all(running.map((move) => move.finished)).then(finish, finish);
    });
    return () => {
      active = false;
      for (const move of exitMoves) if (move.playState !== 'finished') move.cancel();
    };
  }, [exiting, exitStartedAt, startClip]);

  const settleStartRef = useRef(onSettleStart);
  useLayoutEffect(() => {
    settleStartRef.current = onSettleStart;
  }, [onSettleStart]);
  const [space] = useState<CardSpace>(() => ({
    settle: () => {
      const el = box.current;
      const receipt = content.current;
      if (!el || !receipt || typeof el.animate !== 'function' || prefersReducedMotion()) return;
      const before = receipt.getBoundingClientRect().height;
      queueMicrotask(() => {
        if (box.current !== el || !el.isConnected || prefersReducedMotion()) return;
        if (settling.current?.playState === 'running' || settling.current?.pending) return;
        const after = receipt.getBoundingClientRect().height;
        if (before - after < 1) return;
        stopMotion();
        settleStartRef.current?.(performance.now());
        moves.current = moveFollowingRows(el, before - after, SETTLE_MS);
        if (after < 1) return;
        settling.current = receipt.animate([{ opacity: 0.75 }, { opacity: 1 }], {
          duration: SETTLE_MS,
          easing: EASE,
        });
        moves.current.push(settling.current);
      });
    },
  }));

  return (
    <div ref={box} className={exiting ? 'flow-root h-0' : 'flow-root'}>
      <div
        ref={content}
        className="flow-root"
        style={exiting && startClip > 0 ? { clipPath: `inset(0 0 ${startClip}% 0)` } : undefined}
      >
        <CardSpaceContext.Provider value={space}>{children}</CardSpaceContext.Provider>
      </div>
    </div>
  );
}
