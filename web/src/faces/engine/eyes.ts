// Adapted from milind-soni/OpenMausBot src/components/cursor-face-data.ts @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)
import type { EyeStyle } from '../face-spec';

export const FACE_BOX = 228.541;
export const FACE_CENTRE: [number, number] = [FACE_BOX / 2, FACE_BOX / 2];
export const GAZE_TRAVEL = { x: 20, y: 12 };

export type Point = [number, number];
export type Ring = Point[];

const RING_POINTS = 48;

export const EYE_LAYOUT = { spacing: 0.28, line: 0.48 } as const;

export type EyeParams = {
  w: number;
  h: number;
  r: number;
  tilt: number;
  arc: number;
  dx: number;
  dy: number;
  lid: number;
  lidTilt: number;
  taper: number;
  weight: number;
};

export const EXPRESSIONS = [
  'rest',
  'glance',
  'blink',
  'up',
  'down',
  'happy',
  'sad',
  'sleepy',
  'asleep',
  'wide',
  'wink',
  'squint',
  'focus',
  'bored',
  'plead',
  'closed',
] as const;
export type Expression = (typeof EXPRESSIONS)[number];
export type Side = 'left' | 'right';

const BASE: Omit<EyeParams, 'w' | 'h'> = {
  r: 1,
  tilt: 0,
  arc: 0,
  dx: 0,
  dy: 0,
  lid: 0,
  lidTilt: 0,
  taper: 0.12,
  weight: 0.42,
};

const STYLE_REST: Record<EyeStyle, EyeParams> = {
  pill: { ...BASE, w: 0.15, h: 0.33 },
  round: { ...BASE, w: 0.18, h: 0.18 * 1.2 },
  slit: { ...BASE, w: 0.2, h: 0.2 * 0.5, taper: 0 },
};

type Recipe = (rest: EyeParams, side: Side) => EyeParams;

const RECIPES: Record<Exclude<Expression, 'wink'>, Recipe> = {
  rest: (p) => p,
  glance: (p) => p,
  blink: (p) => ({ ...p, lid: 1 }),
  up: (p, side) =>
    side === 'left'
      ? { ...p, h: p.h * 1.06, dy: -0.035 }
      : { ...p, h: p.h * 0.92, dy: -0.06, lid: 0.4, lidTilt: -16 },
  down: (p) => ({ ...p, w: p.w * 1.45, h: p.h * 0.34, dy: 0.06, taper: 0 }),
  focus: (p) => ({ ...p, h: p.h * 0.95, dy: 0.02, lid: 0.34, lidTilt: -32 }),
  bored: (p) => ({ ...p, lid: 0.62, dy: 0.02 }),
  plead: (p) => ({ ...p, w: p.w * 1.35, h: p.h * 0.86, dy: -0.01, taper: 0 }),
  happy: (p) => ({ ...p, arc: -1, w: p.w * 0.82, h: p.h * 0.5, weight: 0.7 }),
  sad: (p) => ({ ...p, h: p.h * 1.02, dy: 0.05, lid: 0.42, lidTilt: 32, tilt: 8 }),
  sleepy: (p) => ({ ...p, lid: 0.55 }),
  closed: (p) => ({ ...p, w: 0.17, h: 0.042, dy: 0.01, taper: 0 }),
  asleep: (p) => ({ ...p, arc: 1, w: p.w * 0.78, h: p.h * 0.46, dy: 0.06, weight: 0.55 }),
  wide: (p) => ({ ...p, w: p.w * 1.35, h: p.h * 1.1 }),
  squint: (p) => ({ ...p, h: p.h * 0.6, tilt: -6 }),
};

const MAX_DRAWN_WIDTH = EYE_LAYOUT.spacing * 0.8;

export function expressionParams(style: EyeStyle, expression: Expression, side: Side): EyeParams {
  const rest = STYLE_REST[style];
  const p =
    expression === 'wink'
      ? side === 'left'
        ? rest
        : RECIPES.happy(rest, side)
      : RECIPES[expression](rest, side);
  const drawn = 1 + 0.9 * Math.min(Math.abs(p.arc), 1);
  return p.w * drawn > MAX_DRAWN_WIDTH ? { ...p, w: MAX_DRAWN_WIDTH / drawn } : p;
}

const DENSE = 240;

export function eyeRing(p: EyeParams, side: Side): Ring {
  const unitW = p.w * FACE_BOX;
  const unitH = p.h * FACE_BOX;
  const bend = Math.min(Math.abs(p.arc), 1);
  const crescent = p.weight * unitW;

  const width = unitW * (1 + 0.9 * bend);
  const thick = unitH + (crescent - unitH) * bend;
  const depth = bend * Math.max(unitH - thick, 0.35 * unitW);
  const radius = (Math.min(Math.max(p.r, 0), 1) * Math.min(width, thick)) / 2;
  const half = width / 2;
  const flat = half - radius;
  const sign = Math.sign(p.arc);

  const capDepth = (x: number) => {
    const over = Math.abs(x) - flat;
    return over <= 0 ? 0 : radius - Math.sqrt(Math.max(radius * radius - over * over, 0));
  };
  const centreLine = (x: number) => {
    const u = x / half;
    return sign * depth * (1 - u * u - 0.5);
  };

  const xs: number[] = [];
  for (let k = 0; k <= DENSE; k++) xs.push(half * Math.sin(-Math.PI / 2 + (Math.PI * k) / DENSE));
  const tops = xs.map((x) => centreLine(x) - (thick - 2 * capDepth(x)) / 2);
  const bottoms = xs.map((x) => centreLine(x) + (thick - 2 * capDepth(x)) / 2);
  const topsX = xs.slice();
  const bottomsX = xs.slice();

  const lid = Math.min(Math.max(p.lid, 0), 1);
  if (lid > 0) {
    const highest = Math.min(...tops);
    const lowest = Math.max(...bottoms);
    const lidY = highest + lid * (lowest - highest);
    const outward = side === 'left' ? -1 : 1;
    const slope = Math.tan((p.lidTilt * Math.PI) / 180) * outward;
    for (let k = 0; k < tops.length; k++) {
      const line = lidY + slope * xs[k]!;
      tops[k] = Math.min(Math.max(tops[k]!, line), bottoms[k]!);
    }
  }

  const taper = Math.min(Math.max(p.taper, 0), 0.5);
  if (taper > 0) {
    const highest = Math.min(...tops);
    const lowest = Math.max(...bottoms);
    const span = lowest - highest || 1;
    const squeeze = (x: number, y: number) => x * (1 + taper * (0.5 - (y - highest) / span));
    for (let k = 0; k <= DENSE; k++) {
      const x = xs[k]!;
      topsX[k] = squeeze(x, tops[k]!);
      bottomsX[k] = squeeze(x, bottoms[k]!);
    }
  }

  const dense: Point[] = [];
  for (let k = 0; k <= DENSE; k++) dense.push([topsX[k]!, tops[k]!]);
  for (let k = DENSE; k >= 0; k--) dense.push([bottomsX[k]!, bottoms[k]!]);
  const ring = resample(dense, DENSE / 2, RING_POINTS);

  const sideSign = side === 'left' ? -1 : 1;
  const angle = (sideSign * p.tilt * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const cx = FACE_CENTRE[0] + sideSign * (EYE_LAYOUT.spacing / 2) * FACE_BOX + p.dx * FACE_BOX;
  const cy = EYE_LAYOUT.line * FACE_BOX + p.dy * FACE_BOX;
  return ring.map(([x, y]): Point => [
    round2(cx + x * cos - y * sin),
    round2(cy + x * sin + y * cos),
  ]);
}

function resample(dense: Point[], start: number, count: number): Point[] {
  const n = dense.length;
  const cumulative = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const a = dense[(start + i) % n]!;
    const b = dense[(start + i + 1) % n]!;
    cumulative[i + 1] = cumulative[i]! + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const total = cumulative[n]!;
  const out: Point[] = [];
  let seg = 0;
  for (let i = 0; i < count; i++) {
    const target = (i * total) / count;
    while (seg < n - 1 && cumulative[seg + 1]! < target) seg++;
    const a = dense[(start + seg) % n]!;
    const b = dense[(start + seg + 1) % n]!;
    const span = cumulative[seg + 1]! - cumulative[seg]!;
    const t = span > 0 ? (target - cumulative[seg]!) / span : 0;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const STYLES: readonly EyeStyle[] = ['pill', 'round', 'slit'];

export const EYES: Record<EyeStyle, Record<Expression, [Ring, Ring]>> = Object.fromEntries(
  STYLES.map((style) => [
    style,
    Object.fromEntries(
      EXPRESSIONS.map((expression) => [
        expression,
        [
          eyeRing(expressionParams(style, expression, 'left'), 'left'),
          eyeRing(expressionParams(style, expression, 'right'), 'right'),
        ],
      ]),
    ),
  ]),
) as Record<EyeStyle, Record<Expression, [Ring, Ring]>>;

export const GAZE: Record<Expression, [number, number]> = {
  rest: [0, 0],
  glance: [0, 0],
  blink: [0, 0],
  wide: [0, 0],
  wink: [0, 0],
  squint: [0, 0],
  sleepy: [0, 2],
  up: [-14, -10],
  down: [-6, 12],
  focus: [-6, 7],
  bored: [14, 1],
  plead: [-22, -3],
  happy: [0, -2],
  sad: [4, 14],
  closed: [-6, 0],
  asleep: [4, 8],
};
