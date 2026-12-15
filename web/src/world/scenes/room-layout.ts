import type { Zone } from '../behaviour';
import { depthZ, isCompact, type Projection, type SceneSize } from '../scene';
import {
  CLEARANCE,
  type Arrangement,
  type FurnitureRow,
  type Layout,
  type Point,
  type Rect,
  type Seat,
  type SeatZone,
  type Spot,
} from '../sim';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const FLOOR_LINE = 0.44;

export const DESK_AHEAD = 0.12;

const WORK = { x: 0.14, backRight: 0.5, frontRight: 0.62, rows: [0.3, 0.56, 0.82] };

export const LOUNGE = { x: 0.56, right: 0.89, d: 0.07, window: 0.65 };

export const STUDIO_LAMP = { x: 0.81, d: 0.02 };

export const NOOK = { right: 0.94, left: 0.7, d: 0.7 };

export const EDGE = { x: 0.972, d: [0.32, 0.12] };

const BOUNDS: Rect = { x0: 0, x1: 1, d0: 0, d1: 1 };

const FLOOR: Rect = { x0: 0.08, x1: 0.8, d0: 0.5, d1: 0.97 };

function band({ h }: SceneSize) {
  const top = h * FLOOR_LINE + h * 0.035;
  return { top, bottom: h * 0.93 };
}

const span = (w: number) => w * 0.94;

export const pxAt = (x: number, w: number) => w * 0.03 + x * span(w);

export function project(x: number, d: number, size: SceneSize): Projection {
  const { top, bottom } = band(size);
  return {
    px: pxAt(x, size.w),
    py: top + d * (bottom - top),
    scale: 0.55 + 0.45 * d,
    z: depthZ(d),
  };
}

export function botSize({ w, h }: SceneSize) {
  return clamp(Math.min(h * 0.095, w * 0.068), 34, 84);
}

export const drawnAt = (d: number, size: SceneSize) => botSize(size) * project(0, d, size).scale;

const gapOf = (size: SceneSize) => (botSize(size) * (isCompact(size) ? 1.3 : 1.12)) / span(size.w);

export const COUNTER = { x0: 0.0, x1: 0.09, d: 0.95, spot: 0.8 };

const WINDOW_SPOT = { x: 0.64, d: 0.4 };

export const TV = { x: 0.94, d: 0.96 };

const ARMCHAIR = { x: 0.6, d: 0.95 };

const CUSHION = { x: 0.57, d: 0.64 };

type PastimeProps = {
  spots: Spot[];
  blocked: Rect[];
  counter: boolean;
  poufs: Spot[];
  armchair: Spot | null;
  cushion: Spot | null;
};

export function pastimeProps(size: SceneSize): PastimeProps {
  const gap = gapOf(size);
  const compact = isCompact(size);
  const spots: Spot[] = [];
  const blocked: Rect[] = [];
  if (!compact) {
    spots.push({ id: 'tea', pastime: 'tea', x: 0.045, d: COUNTER.spot, dir: 1, raise: 0 });
    blocked.push({ x0: COUNTER.x0, x1: COUNTER.x1, d0: COUNTER.d - 0.04, d1: COUNTER.d + 0.03 });
  }
  spots.push({ id: 'window', pastime: 'window', ...WINDOW_SPOT, dir: 1, raise: 0 });
  blocked.push({ x0: TV.x - 0.035, x1: TV.x + 0.035, d0: TV.d - 0.04, d1: TV.d + 0.04 });
  const poufs: Spot[] = [];
  for (let i = 0; i < (compact ? 1 : 2); i++) {
    const pouf: Spot = {
      id: `tv-${i}`,
      pastime: 'tv',
      x: TV.x - 0.11 - i * gap * 1.05,
      d: TV.d,
      dir: 1,
      raise: 0.1,
    };
    poufs.push(pouf);
    blocked.push(core(pouf, gap));
  }
  spots.push(...poufs);
  const armchair: Spot | null = compact
    ? null
    : { id: 'armchair', pastime: 'read', ...ARMCHAIR, dir: -1, raise: 0.1 };
  if (armchair) {
    spots.push(armchair);
    blocked.push(core(armchair, gap));
  }
  const cushion: Spot = { id: 'cushion', pastime: 'nap', ...CUSHION, dir: -1, raise: 0 };
  spots.push(cushion);
  blocked.push(core(cushion, gap));
  return { spots, blocked, counter: !compact, poufs, armchair, cushion };
}

const core = (spot: Spot, gap: number): Rect => ({
  x0: spot.x - gap * 0.25,
  x1: spot.x + gap * 0.25,
  d0: spot.d - 0.02,
  d1: spot.d + 0.02,
  spot: spot.id,
});

const seatsIn = (from: number, to: number, gap: number) =>
  Math.max(1, Math.floor((to - from) / gap + 1e-9) + 1);

export function layout(size: SceneSize, studio = false): Layout {
  const { top, bottom } = band(size);
  const aspect = (bottom - top) / span(size.w);
  const gap = gapOf(size);
  const props = pastimeProps(size);
  const passage = Math.max(gap * 1.6, 2 * CLEARANCE * gap * 1.08);
  const pitch = gap + passage;
  const overhang = Math.min(0.035, passage / 2 - gap * 0.2);

  function arrange(counts: Record<SeatZone, number>): Arrangement {
    const seats: Record<SeatZone, Seat[]> = { work: [], lounge: [], nook: [], edge: [] };
    const rows: Record<SeatZone, FurnitureRow[]> = { work: [], lounge: [], nook: [], edge: [] };
    const blocked: Rect[] = [];

    let left = counts.work;
    WORK.rows.forEach((d, r) => {
      const right = r === 0 ? WORK.backRight : WORK.frontRight;
      const pairs = Math.max(1, Math.floor((right - WORK.x - gap) / pitch + 1e-9) + 1);
      for (let p = 0; p < pairs && (left > 0 || (r === 0 && p === 0)); p++) {
        const x = WORK.x + p * pitch;
        const k = Math.min(2, Math.max(0, left));
        const builtIn = studio && r === 0 && p === 0;
        const raise = builtIn
          ? (project(x, d, size).py - size.h * 0.37) / drawnAt(d, size) - 0.22
          : 0;
        for (let i = 0; i < k; i++) seats.work.push({ x: x + i * gap, d, row: r, raise });
        left -= k;
        if (builtIn) continue;
        const deskD = d + DESK_AHEAD;
        const x0 = x - overhang;
        const x1 = x + gap + overhang;
        rows.work.push({ d: deskD, x0, x1, seats: k });
        blocked.push({ x0, x1, d0: deskD - 0.035, d1: deskD + 0.02 });
      }
    });

    const sofa = Math.min(counts.lounge, seatsIn(LOUNGE.x, studio ? 0.78 : LOUNGE.right, gap));
    const sofaRaise = studio
      ? (project(LOUNGE.x, LOUNGE.d, size).py - size.h * 0.326) / drawnAt(LOUNGE.d, size)
      : 0.08;
    for (let i = 0; i < sofa; i++)
      seats.lounge.push({ x: LOUNGE.x + i * gap, d: LOUNGE.d, row: 0, raise: sofaRaise });
    if (!studio)
      rows.lounge.push({
        d: LOUNGE.d,
        x0: LOUNGE.x - 0.06,
        x1: LOUNGE.x + (Math.max(sofa, 2) - 1) * gap + 0.06,
        seats: sofa,
      });

    const nook = Math.min(counts.nook, seatsIn(NOOK.left, NOOK.right, gap));
    for (let i = 0; i < nook; i++)
      seats.nook.push({ x: NOOK.right - i * gap, d: NOOK.d, row: 0, raise: 0 });
    rows.nook.push({
      d: NOOK.d,
      x0: NOOK.right - (Math.max(nook, 1) - 1) * gap - 0.055,
      x1: NOOK.right + 0.055,
      seats: nook,
    });

    const edge = Math.min(counts.edge, EDGE.d.length);
    for (let i = 0; i < edge; i++) seats.edge.push({ x: EDGE.x, d: EDGE.d[i]!, row: 0, raise: 0 });

    const first = rows.nook[0];
    let lamp: Point | undefined;
    if (first) {
      lamp = studio ? STUDIO_LAMP : { x: lampAt(first, size), d: NOOK.d - 0.1 };
      blocked.push({
        x0: lamp.x - gap * 0.12,
        x1: lamp.x + gap * 0.12,
        d0: NOOK.d - 0.13,
        d1: NOOK.d - 0.07,
      });
    }

    return { seats, rows, blocked: [...blocked, ...props.blocked], spots: props.spots, lamp };
  }

  return {
    bounds: BOUNDS,
    floor: FLOOR,
    aspect,
    gap,
    facing: { lounge: 1, nook: -1, edge: -1 } as Partial<Record<Zone, 1 | -1>>,
    arrange,
  };
}

export function deskTop(deskD: number, size: SceneSize) {
  const seatD = deskD - DESK_AHEAD;
  return project(0, seatD, size).py - drawnAt(seatD, size) * 0.22;
}

export function lampAt(row: FurnitureRow, size: SceneSize): number {
  const footprint = botSize(size) * (0.8 + 0.2 * NOOK.d);
  return row.x0 - (footprint * 0.55) / span(size.w);
}
