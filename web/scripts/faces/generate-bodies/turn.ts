import type { Field } from './builders';
import { edt } from './sdf';

export const DEPTH = 0.28;
const EDGE = DEPTH / 2;
const CLOSE = 0.15;

const ORIGIN = -60;
const STEP = 0.75;
const SIZE = 428;

const SMOOTHING = 3;

export interface BodyBase {
  axis: [number, number];
  width: number;
}

export function baseOf(field: Field): BodyBase {
  let sx = 0;
  let sy = 0;
  let n = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  for (let j = 0; j < SIZE; j++) {
    const y = ORIGIN + j * STEP;
    for (let i = 0; i < SIZE; i++) {
      const x = ORIGIN + i * STEP;
      if (field(x, y) >= 0) continue;
      sx += x;
      sy += y;
      n++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
  }
  return { axis: [sx / n, sy / n], width: maxX - minX };
}

function signed(mask: Uint8Array): Float32Array {
  const inside = edt(mask, SIZE, 1);
  const outside = edt(mask, SIZE, 0);
  const out = new Float32Array(SIZE * SIZE);
  for (let k = 0; k < out.length; k++)
    out[k] = (mask[k] ? Math.sqrt(inside[k]!) : -Math.sqrt(outside[k]!)) * STEP;
  return out;
}

function threshold(field: Float32Array, atLeast: number): Uint8Array {
  const mask = new Uint8Array(field.length);
  for (let k = 0; k < field.length; k++) mask[k] = field[k]! >= atLeast ? 1 : 0;
  return mask;
}

function sample(field: Float32Array, x: number, y: number): number {
  const fx = (x - ORIGIN) / STEP;
  const fy = (y - ORIGIN) / STEP;
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  if (i < 0 || j < 0 || i >= SIZE - 1 || j >= SIZE - 1) return -1e9;
  const tx = fx - i;
  const ty = fy - j;
  const at = (a: number, b: number) => field[b * SIZE + a]!;
  return (
    (at(i, j) * (1 - tx) + at(i + 1, j) * tx) * (1 - ty) +
    (at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx) * ty
  );
}

export function turnedRing(
  field: Field,
  base: BodyBase,
  yawDegrees: number,
  points: number,
): number[] {
  const edge = EDGE * base.width;
  const close = CLOSE * base.width;
  const squeeze = Math.cos((yawDegrees * Math.PI) / 180);
  const [ax, ay] = base.axis;

  const core = new Uint8Array(SIZE * SIZE);
  for (let j = 0; j < SIZE; j++) {
    const y = ORIGIN + j * STEP;
    for (let i = 0; i < SIZE; i++) {
      const x = ax + (ORIGIN + i * STEP - ax) / squeeze;
      core[j * SIZE + i] = field(x, y) + edge < 0 ? 1 : 0;
    }
  }
  const grown = threshold(signed(core), -(edge + close));
  const final = signed(threshold(signed(grown), close));

  const radii: number[] = [];
  for (let k = 0; k < points; k++) {
    const angle = (2 * Math.PI * k) / points;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let outside = 200;
    let inside = outside;
    while (inside > 0 && sample(final, ax + dx * inside, ay + dy * inside) < 0) inside -= 0.5;
    for (let it = 0; it < 30; it++) {
      const mid = (inside + outside) / 2;
      if (sample(final, ax + dx * mid, ay + dy * mid) < 0) outside = mid;
      else inside = mid;
    }
    radii.push((inside + outside) / 2);
  }
  let smooth = radii;
  for (let pass = 0; pass < SMOOTHING; pass++) {
    smooth = smooth.map(
      (r, k) => (smooth[(k - 1 + points) % points]! + 2 * r + smooth[(k + 1) % points]!) / 4,
    );
  }
  const out: number[] = [];
  smooth.forEach((r, k) => {
    const angle = (2 * Math.PI * k) / points;
    out.push(ax + Math.cos(angle) * r, ay + Math.sin(angle) * r);
  });
  return out;
}
