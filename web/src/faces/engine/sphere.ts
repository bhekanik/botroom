import { FACE_BOX, FACE_CENTRE, type Point, type Ring } from './eyes';

export const SPHERE_RADIUS = FACE_BOX / 2;

const CAMERA = 3.5;

export const REST_GAZE = { yaw: 22, pitch: 10, roll: -8 } as const;

export const GAZE_RANGE = { yaw: [-10, 42], pitch: [-4, 24] } as const;

const DEG = Math.PI / 180;

export type Orientation = { yaw: number; pitch: number; roll?: number };

export function projectPoint(
  x: number,
  y: number,
  o: Orientation,
): { x: number; y: number; z: number } {
  const r = SPHERE_RADIUS;
  const lon = (x - FACE_CENTRE[0]) / r;
  const lat = (y - FACE_CENTRE[1]) / r;
  const x0 = r * Math.cos(lat) * Math.sin(lon);
  const y0 = r * Math.sin(lat);
  const z0 = r * Math.cos(lat) * Math.cos(lon);
  const yaw = o.yaw * DEG;
  const pitch = o.pitch * DEG;
  const x1 = x0 * Math.cos(yaw) + z0 * Math.sin(yaw);
  const z1 = -x0 * Math.sin(yaw) + z0 * Math.cos(yaw);
  const y2 = y0 * Math.cos(pitch) - z1 * Math.sin(pitch);
  const z2 = y0 * Math.sin(pitch) + z1 * Math.cos(pitch);
  const depth = CAMERA * r;
  const k = (depth - r) / (depth - z2);
  const roll = (o.roll ?? 0) * DEG;
  const sx = x1 * k;
  const sy = y2 * k;
  return {
    x: FACE_CENTRE[0] + sx * Math.cos(roll) - sy * Math.sin(roll),
    y: FACE_CENTRE[1] + sx * Math.sin(roll) + sy * Math.cos(roll),
    z: z2,
  };
}

export function projectRing(ring: Ring, o: Orientation, sx = 1, sy = 1): { ring: Ring; z: number } {
  let cx = 0;
  let cy = 0;
  for (const p of ring) {
    cx += p[0];
    cy += p[1];
  }
  cx /= ring.length;
  cy /= ring.length;
  const out: Point[] = [];
  for (const p of ring) {
    const q = projectPoint(cx + (p[0] - cx) * sx, cy + (p[1] - cy) * sy, o);
    out.push([q.x, q.y]);
  }
  return { ring: out, z: projectPoint(cx, cy, o).z };
}
