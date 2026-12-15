// Adapted from milind-soni/OpenMausBot scripts/mascot-bodies/builders.ts and draw.ts @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)

export type Field = (x: number, y: number) => number;

export interface BodyDef {
  id: string;
  name: string;
  field: Field;
}

type Point = [number, number];

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const circle =
  (cx: number, cy: number, r: number): Field =>
  (x, y) =>
    Math.hypot(x - cx, y - cy) - r;

const polygon =
  (pts: Point[]): Field =>
  (x, y) => {
    let d = (x - pts[0]![0]) ** 2 + (y - pts[0]![1]) ** 2;
    let s = 1;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i++) {
      const pi = pts[i]!;
      const pj = pts[j]!;
      const ex = pj[0] - pi[0];
      const ey = pj[1] - pi[1];
      const wx = x - pi[0];
      const wy = y - pi[1];
      const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1);
      d = Math.min(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2);
      const c1 = y >= pi[1];
      const c2 = y < pj[1];
      const c3 = ex * wy > ey * wx;
      if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
    }
    return s * Math.sqrt(d);
  };

const roundedPolygon = (pts: Point[], radius: number): Field => {
  const f = polygon(pts);
  return (x, y) => f(x, y) - radius;
};

const smooth =
  (k: number, ...fs: Field[]): Field =>
  (x, y) => {
    let a = fs[0]!(x, y);
    for (let i = 1; i < fs.length; i++) {
      const b = fs[i]!(x, y);
      const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
      a = lerp(b, a, h) - k * h * (1 - h);
    }
    return a;
  };

const rotate = (f: Field, degrees: number): Field => {
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return (x, y) => {
    const dx = x - 100;
    const dy = y - 100;
    return f(100 + dx * c + dy * s, 100 - dx * s + dy * c);
  };
};

const regular = (sides: number, radius: number, start: number): Point[] =>
  Array.from({ length: sides }, (_, i) => {
    const a = ((start + (360 * i) / sides) * Math.PI) / 180;
    return [100 + Math.cos(a) * radius, 100 + Math.sin(a) * radius] as Point;
  });

const petals = (
  count: number,
  distance: number,
  radius: number,
  centre: number,
  start: number,
  k: number,
): Field =>
  smooth(
    k,
    circle(100, 100, centre),
    ...Array.from({ length: count }, (_, i) => {
      const a = ((start + (360 * i) / count) * Math.PI) / 180;
      return circle(100 + Math.cos(a) * distance, 100 + Math.sin(a) * distance, radius);
    }),
  );

export const BODY_DEFS: BodyDef[] = [
  {
    id: 'blob',
    name: 'Blob',
    field: smooth(
      40,
      circle(100, 108, 74),
      circle(62, 72, 44),
      circle(138, 70, 40),
      circle(140, 136, 46),
    ),
  },
  { id: 'pebble', name: 'Pebble', field: smooth(30, circle(100, 102, 86), circle(108, 92, 82)) },
  { id: 'squircle', name: 'Squircle', field: rotate(roundedPolygon(regular(4, 52, 45), 40), 14) },
  { id: 'capsule', name: 'Capsule', field: smooth(60, circle(64, 104, 52), circle(138, 98, 58)) },
  { id: 'drop', name: 'Drop', field: smooth(70, circle(108, 122, 72), circle(64, 46, 26)) },
  {
    id: 'shield',
    name: 'Shield',
    field: roundedPolygon(
      [
        [70, 40],
        [168, 132],
        [36, 164],
      ],
      30,
    ),
  },
  { id: 'hexagon', name: 'Hexagon', field: roundedPolygon(regular(5, 58, -80), 38) },
  { id: 'diamond', name: 'Diamond', field: rotate(petals(4, 58, 36, 56, -90, 46), 10) },
  { id: 'star', name: 'Star', field: petals(5, 62, 38, 50, -90, 34) },
  {
    id: 'cloud',
    name: 'Cloud',
    field: smooth(
      22,
      circle(100, 132, 56),
      circle(46, 120, 40),
      circle(156, 124, 40),
      circle(78, 76, 44),
      circle(136, 80, 38),
    ),
  },
  {
    id: 'heart',
    name: 'Heart',
    field: smooth(46, circle(66, 82, 52), circle(136, 84, 50), circle(100, 136, 50)),
  },
  { id: 'clover', name: 'Clover', field: petals(4, 58, 44, 42, -45, 36) },
];

export const BODY_IDS: string[] = BODY_DEFS.map((s) => s.id);
