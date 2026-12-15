// Adapted from milind-soni/OpenMausBot scripts/gen-mascot-bodies.ts @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { BODIES } from '../../../src/faces/face-spec';
import { ringAtYaw, ringPath } from '../../../src/faces/engine/body-path';
import { EYES, FACE_BOX, FACE_CENTRE } from '../../../src/faces/engine/eyes';
import { GAZE_RANGE, REST_GAZE, projectRing } from '../../../src/faces/engine/sphere';
import { BODY_DEFS } from './builders';
import { MIN_RADIUS_RATIO, minRadiusRatio } from './curvature';
import { boundsOf, type Bounds } from './geometry';
import { maskFromPolylines } from './raster';
import { fieldFromMask, type Sdf } from './sdf';
import { buildClouds, clearanceAt, maxScaleAt, type Cloud } from './solve';
import { baseOf, turnedRing } from './turn';

const YAWS = [-10, 5, 20, 35, 50];
const POINTS = 120;
const RASTER_SIZE = 256;
const CAP = 1;
const NUDGE = 16;
const NUDGE_STEP = 2;

const CHECK_YAWS = [GAZE_RANGE.yaw[0], 5, 20, 35, GAZE_RANGE.yaw[1]];
const CHECK_PITCHES = [GAZE_RANGE.pitch[0], REST_GAZE.pitch, GAZE_RANGE.pitch[1]];
const CLOUDS: Cloud[][] = CHECK_YAWS.map((yaw) =>
  CHECK_PITCHES.flatMap((pitch) => buildClouds({ yaw, pitch, roll: REST_GAZE.roll })),
);

const round = (n: number, places: number) => Number(n.toFixed(places));

interface Anchor {
  x: number;
  y: number;
  scale: number;
}

interface Solved {
  id: string;
  name: string;
  rings: number[][];
  axis: [number, number];
  head: Bounds;
  sdfs: Sdf[];
  radius: number;
  scale: number;
}

const OFFSETS = (() => {
  const out: [number, number][] = [];
  for (let dy = -NUDGE; dy <= NUDGE; dy += NUDGE_STEP)
    for (let dx = -NUDGE; dx <= NUDGE; dx += NUDGE_STEP) out.push([dx, dy]);
  return out.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
})();

const pairs = (flat: number[]): [number, number][] =>
  Array.from({ length: flat.length / 2 }, (_, i) => [flat[2 * i]!, flat[2 * i + 1]!]);

function clearance(body: Solved, x: number, y: number, scale: number): number {
  let worst = Infinity;
  body.sdfs.forEach((sdf, i) => {
    worst = Math.min(worst, clearanceAt(CLOUDS[i]!, sdf, x, y, scale));
  });
  return worst;
}

function solveBody(def: (typeof BODY_DEFS)[number]): Solved {
  const base = baseOf(def.field);
  const stage = YAWS.map((yaw) => turnedRing(def.field, base, yaw, POINTS));
  const union = boundsOf(stage.map(pairs));
  const scale = FACE_BOX / Math.max(union.maxX - union.minX, union.maxY - union.minY);
  const tx = (FACE_BOX - (union.maxX - union.minX) * scale) / 2 - union.minX * scale;
  const ty = (FACE_BOX - (union.maxY - union.minY) * scale) / 2 - union.minY * scale;
  const rings = stage.map((ring) =>
    ring.map((v, k) => round(k % 2 === 0 ? v * scale + tx : v * scale + ty, 2)),
  );
  const axis: [number, number] = [
    round(base.axis[0] * scale + tx, 2),
    round(base.axis[1] * scale + ty, 2),
  ];
  const radius = Math.min(...rings.map((ring) => minRadiusRatio(ringPath(ring))));
  const sdfs = CHECK_YAWS.map((yaw) =>
    fieldFromMask(
      maskFromPolylines([pairs(ringAtYaw(YAWS, rings, yaw))], RASTER_SIZE),
      RASTER_SIZE,
    ),
  );
  const solved: Solved = {
    id: def.id,
    name: def.name,
    rings,
    axis,
    head: boundsOf([pairs(rings[0]!)]),
    sdfs,
    radius,
    scale: 0,
  };
  let best = 0;
  for (const [dx, dy] of OFFSETS) {
    let fit = CAP;
    for (const [i, sdf] of sdfs.entries())
      fit = Math.min(fit, maxScaleAt(CLOUDS[i]!, sdf, axis[0] + dx, axis[1] + dy, CAP));
    best = Math.max(best, fit);
    if (best >= CAP) break;
  }
  solved.scale = Math.floor(best * 1000) / 1000;
  return solved;
}

function place(body: Solved, scale: number): { anchor: Anchor; clearance: number } {
  for (const [dx, dy] of OFFSETS) {
    const anchor = { x: round(body.axis[0] + dx, 2), y: round(body.axis[1] + dy, 2), scale };
    const c = clearance(body, anchor.x, anchor.y, scale);
    if (c >= 0) return { anchor, clearance: c };
  }
  throw new Error(
    `the eyes touch ${body.id}'s edge at every placement within ${NUDGE} units. Fix the geometry; this check must not be relaxed.`,
  );
}

function restProportions(body: Solved, anchor: Anchor) {
  const [left, right] = EYES.pill.rest.map(
    (ring) => projectRing(ring, { ...REST_GAZE, roll: 0 }).ring,
  );
  const toBody = (ring: [number, number][]) =>
    boundsOf([
      ring.map(([x, y]): [number, number] => [
        anchor.x + (x - FACE_CENTRE[0]) * anchor.scale,
        anchor.y + (y - FACE_CENTRE[1]) * anchor.scale,
      ]),
    ]);
  const a = toBody(left!);
  const b = toBody(right!);
  const head = boundsOf([pairs(ringAtYaw(YAWS, body.rings, REST_GAZE.yaw))]);
  const width = head.maxX - head.minX;
  const cx = (q: Bounds) => (q.minX + q.maxX) / 2;
  return { eye: (a.maxX - a.minX) / width, apart: (cx(b) - cx(a)) / width };
}

const quote = (s: string) => JSON.stringify(s);

function emit(bodies: { body: Solved; anchor: Anchor }[]): string {
  const entries = bodies
    .map(({ body, anchor }) =>
      [
        `  ${body.id}: {`,
        `    id: ${quote(body.id)},`,
        `    name: ${quote(body.name)},`,
        `    axis: [${body.axis.join(', ')}],`,
        `    anchor: { x: ${anchor.x}, y: ${anchor.y}, scale: ${anchor.scale} },`,
        `    head: { minX: ${round(body.head.minX, 2)}, minY: ${round(body.head.minY, 2)}, maxX: ${round(body.head.maxX, 2)}, maxY: ${round(body.head.maxY, 2)} },`,
        `    rings: [`,
        ...body.rings.map((ring) => `      [${ring.join(',')}],`),
        `    ],`,
        `  },`,
      ].join('\n'),
    )
    .join('\n');

  return `// Adapted from milind-soni/OpenMausBot shared/mascot-bodies.ts @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)
import type { BodyId } from "../face-spec";

export const BODY_YAWS = [${YAWS.join(', ')}] as const;

export const BODY_RING_POINTS = ${POINTS};

export interface BodyShape {
  id: BodyId;
  name: string;
  axis: [number, number];
  anchor: { x: number; y: number; scale: number };
  head: { minX: number; minY: number; maxX: number; maxY: number };
  rings: number[][];
}

export const BODY_SHAPES: Record<BodyId, BodyShape> = {
${entries}
};
`;
}

function main(): void {
  const ids = BODY_DEFS.map((d) => d.id);
  if (ids.join() !== BODIES.join())
    throw new Error(`builders list ${ids.join()} but face-spec BODIES is ${BODIES.join()}`);

  const solved = BODY_DEFS.map(solveBody);
  const sharp = solved.filter((s) => s.radius < MIN_RADIUS_RATIO);
  const shared = Math.min(...solved.map((s) => s.scale));
  const width = Math.max(...ids.map((id) => id.length));
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  console.log(
    `shared face scale ${shared}; curvature floor ${pct(MIN_RADIUS_RATIO)} of width; yaws ${YAWS.join(', ')}`,
  );
  console.log(`${'body'.padEnd(width)}  min radius  own max  clearance  eye/width  apart/width`);
  const placed = solved.map((body) => {
    const { anchor, clearance: c } =
      shared > 0 ? place(body, shared) : { anchor: { x: 0, y: 0, scale: 0 }, clearance: NaN };
    const p = restProportions(body, anchor);
    console.log(
      [
        body.id.padEnd(width),
        pct(body.radius).padStart(10),
        body.scale.toFixed(3).padStart(7),
        c.toFixed(1).padStart(9),
        pct(p.eye).padStart(9),
        pct(p.apart).padStart(11),
      ].join('  '),
    );
    return { body, anchor };
  });
  if (sharp.length)
    throw new Error(`too sharp: ${sharp.map((s) => `${s.id} ${pct(s.radius)}`).join(', ')}`);
  if (shared <= 0) throw new Error('a body cannot hold the face at any scale');

  const out = fileURLToPath(new URL('../../../src/faces/engine/bodies.ts', import.meta.url));
  writeFileSync(out, emit(placed));
  console.log(`wrote ${out}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
