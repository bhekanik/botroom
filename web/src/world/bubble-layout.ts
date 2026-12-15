import type { BubbleKind } from './behaviour';
import type { SceneSize } from './scene';

export type BubbleRequest<E = HTMLElement> = {
  id: string;
  el: E;
  tail: E | null;
  kind: BubbleKind;
  priority: number;
  anchorX: number;
  headY: number;
  drawn: number;
  width: number;
  height: number;
};

export type BubbleMode = 'full' | 'mini' | 'hidden';

export type PlacedBubble<E = HTMLElement> = BubbleRequest<E> & {
  mode: BubbleMode;
  left: number;
  top: number;
  tailX: number;
  tailVisible: boolean;
};

export type BubbleBounds = { left: number; top: number; right: number; bottom: number };
export type Obstacle = BubbleBounds & { id: string };

const MINI = 18;
const EDGE = 6;
const PAD = 4;
const TAIL = 9;
const TAIL_HALF = 10;
const TAIL_INSET = 14;
const DECOR: ReadonlySet<BubbleKind> = new Set(['wait', 'sleep']);

const overlaps = (a: BubbleBounds, b: BubbleBounds, pad = PAD) =>
  a.left < b.right + pad &&
  b.left < a.right + pad &&
  a.top < b.bottom + pad &&
  b.top < a.bottom + pad;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function layoutBubbles<E>(
  requests: readonly BubbleRequest<E>[],
  size: SceneSize,
  faces: readonly Obstacle[] = [],
  controls: readonly BubbleBounds[] = [],
): PlacedBubble<E>[] {
  const sorted = [...requests].sort(
    (a, b) => a.priority - b.priority || a.anchorX - b.anchorX || a.id.localeCompare(b.id),
  );
  const placed: PlacedBubble<E>[] = [];
  const taken = [...controls];

  for (const r of sorted) {
    const others = faces.filter((f) => f.id !== r.id);
    const clear = (rect: BubbleBounds) =>
      !taken.some((t) => overlaps(rect, t)) && !others.some((f) => overlaps(rect, f, 1));
    const spot = findFull(r, size, clear, controls);
    if (spot) {
      taken.push(spot.rect);
      placed.push({
        ...r,
        mode: 'full',
        left: spot.rect.left,
        top: spot.rect.top,
        tailX: spot.tailX,
        tailVisible: spot.tailVisible,
      });
      continue;
    }
    if (!DECOR.has(r.kind)) {
      const mini = findMini(r, size, clear);
      if (mini) {
        taken.push(mini);
        placed.push({
          ...r,
          mode: 'mini',
          left: mini.left,
          top: mini.top,
          tailX: 0,
          tailVisible: false,
        });
        continue;
      }
    }
    if (r.kind === 'speech') {
      const mini =
        findMini(r, size, (rect) => !taken.some((t) => overlaps(rect, t)), true) ??
        findMini(r, size, () => true)!;
      taken.push(mini);
      placed.push({
        ...r,
        mode: 'mini',
        left: mini.left,
        top: mini.top,
        tailX: 0,
        tailVisible: false,
      });
      continue;
    }
    placed.push({ ...r, mode: 'hidden', left: 0, top: 0, tailX: 0, tailVisible: false });
  }
  return placed;
}

function findFull<E>(
  r: BubbleRequest<E>,
  size: SceneSize,
  clear: (rect: BubbleBounds) => boolean,
  controls: readonly BubbleBounds[],
) {
  const w = Math.max(r.width, 1);
  const h = Math.max(r.height, 1);
  if (w > size.w - EDGE * 2) return null;
  const reach = Math.max(0, w / 2 - TAIL_INSET - TAIL_HALF);
  const shifts = [0, reach * 0.5, -reach * 0.5, reach, -reach];
  const baseTop = r.headY - h - TAIL;
  const tops = [baseTop, baseTop - h * 0.6];
  if (r.kind === 'speech' || r.kind === 'muted') {
    for (const control of controls) {
      if (baseTop < control.bottom + PAD && baseTop + h > control.top - PAD)
        tops.push(control.top - PAD - h);
    }
  }
  for (const top of tops) {
    if (top < EDGE) continue;
    for (const shift of shifts) {
      const left = clamp(r.anchorX - w / 2 + shift, EDGE, size.w - w - EDGE);
      const rect = { left, top, right: left + w, bottom: top + h };
      if (!clear(rect)) continue;
      const tailX = clamp(
        r.anchorX - left - TAIL_HALF,
        TAIL_INSET - TAIL_HALF,
        w - TAIL_INSET - TAIL_HALF,
      );
      const reaches = Math.abs(left + tailX + TAIL_HALF - r.anchorX) < 2;
      const tail = {
        left: left + tailX,
        right: left + tailX + TAIL_HALF * 2,
        top: rect.bottom,
        bottom: rect.bottom + TAIL + 1,
      };
      return {
        rect,
        tailX,
        tailVisible:
          reaches && top === baseTop && !controls.some((control) => overlaps(tail, control)),
      };
    }
  }
  return null;
}

function findMini<E>(
  r: BubbleRequest<E>,
  size: SceneSize,
  clear: (rect: BubbleBounds) => boolean,
  wide = false,
): BubbleBounds | null {
  const spots: [number, number][] = [
    [0.36, 0],
    [-0.36, 0],
  ];
  if (wide)
    for (const dy of [0, -0.5, 0.5, -1])
      for (const dx of [0, 0.7, -0.7, 1.1, -1.1]) spots.push([dx, dy]);
  for (const [dx, dy] of spots) {
    const cx = r.anchorX + dx * r.drawn;
    const left = clamp(cx - MINI / 2, EDGE, size.w - MINI - EDGE);
    const top = clamp(r.headY - MINI * 0.6 + dy * r.drawn, EDGE, size.h - MINI - EDGE);
    const rect = { left, top, right: left + MINI, bottom: top + MINI };
    if (clear(rect)) return rect;
  }
  return null;
}
