import { boundsOf, flatten } from './geometry';

type Point = [number, number];

export const MIN_RADIUS_RATIO = 0.12;

const SAMPLES = 512;

const CHORD = 0.025;

function resample(line: Point[], count: number): Point[] {
  const closed = [...line, line[0]!];
  const lengths = [0];
  for (let i = 1; i < closed.length; i++) {
    lengths.push(
      lengths[i - 1]! +
        Math.hypot(closed[i]![0] - closed[i - 1]![0], closed[i]![1] - closed[i - 1]![1]),
    );
  }
  const total = lengths[lengths.length - 1]!;
  const out: Point[] = [];
  let seg = 0;
  for (let i = 0; i < count; i++) {
    const target = (i * total) / count;
    while (seg < closed.length - 2 && lengths[seg + 1]! < target) seg++;
    const a = closed[seg]!;
    const b = closed[seg + 1]!;
    const span = lengths[seg + 1]! - lengths[seg]!;
    const t = span > 0 ? (target - lengths[seg]!) / span : 0;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

function circumradius(a: Point, b: Point, c: Point): number {
  const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
  const ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const cross = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  return cross < 1e-12 ? Infinity : (ab * bc * ca) / (2 * cross);
}

export function minRadiusRatio(d: string): number {
  const lines = flatten(d, 0.01);
  const bounds = boundsOf(lines);
  const width = bounds.maxX - bounds.minX;
  let worst = Infinity;
  for (const line of lines) {
    const pts = resample(line, SAMPLES);
    const perimeter = pts.reduce(
      (sum, p, i) =>
        sum + Math.hypot(pts[(i + 1) % SAMPLES]![0] - p[0], pts[(i + 1) % SAMPLES]![1] - p[1]),
      0,
    );
    const step = Math.max(1, Math.round((CHORD * width) / (perimeter / SAMPLES)));
    for (let i = 0; i < SAMPLES; i++) {
      const r = circumradius(
        pts[(i - step + SAMPLES) % SAMPLES]!,
        pts[i]!,
        pts[(i + step) % SAMPLES]!,
      );
      if (r < worst) worst = r;
    }
  }
  return worst / width;
}
