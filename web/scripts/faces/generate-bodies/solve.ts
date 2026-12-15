// Adapted from milind-soni/OpenMausBot web/src/faces/engine/generate-bodies/solve.ts @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)
import type { EyeStyle } from '../../../src/faces/face-spec';
import { EXPRESSIONS, EYES, FACE_CENTRE } from '../../../src/faces/engine/eyes';
import { projectRing, type Orientation } from '../../../src/faces/engine/sphere';
import { sampleSdf, type Sdf } from './sdf';

const PAD = 3;

const MAX_EYE_SCALE = 1.25;

const STYLES: readonly EyeStyle[] = ['pill', 'round', 'slit'];

export type Cloud = Float32Array;

export function buildClouds(orientation: Orientation): Cloud[] {
  const clouds: Cloud[] = [];
  for (const style of STYLES) {
    for (const expression of EXPRESSIONS) {
      const xs: number[] = [];
      for (const ring of EYES[style][expression]) {
        for (const scale of [1, MAX_EYE_SCALE]) {
          for (const [x, y] of projectRing(ring, orientation, scale, scale).ring)
            xs.push(x - FACE_CENTRE[0], y - FACE_CENTRE[1]);
        }
      }
      clouds.push(new Float32Array(xs));
    }
  }
  return clouds;
}

export function clearanceAt(
  clouds: Cloud[],
  sdf: Sdf,
  ax: number,
  ay: number,
  scale: number,
): number {
  let worst = Infinity;
  for (const pts of clouds) {
    for (let i = 0; i < pts.length; i += 2) {
      const margin = sampleSdf(sdf, ax + pts[i]! * scale, ay + pts[i + 1]! * scale) - PAD;
      if (margin < worst) {
        worst = margin;
        if (worst < 0) return worst;
      }
    }
  }
  return worst;
}

export function maxScaleAt(clouds: Cloud[], sdf: Sdf, ax: number, ay: number, cap: number): number {
  if (clearanceAt(clouds, sdf, ax, ay, 0.02) < 0) return 0;
  let lo = 0.02;
  let hi = cap;
  if (clearanceAt(clouds, sdf, ax, ay, hi) >= 0) return hi;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (clearanceAt(clouds, sdf, ax, ay, mid) >= 0) lo = mid;
    else hi = mid;
  }
  return lo;
}
