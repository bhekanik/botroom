export function ringAtYaw(
  yaws: readonly number[],
  rings: readonly (readonly number[])[],
  yaw: number,
): number[] {
  const last = yaws.length - 1;
  if (yaw <= yaws[0]!) return [...rings[0]!];
  if (yaw >= yaws[last]!) return [...rings[last]!];
  let i = 0;
  while (yaw > yaws[i + 1]!) i++;
  const t = (yaw - yaws[i]!) / (yaws[i + 1]! - yaws[i]!);
  const a = rings[i]!;
  const b = rings[i + 1]!;
  return a.map((v, k) => v + (b[k]! - v) * t);
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

export type Cubics = {
  start: [number, number];
  segments: [number, number, number, number, number, number][];
};

export function ringCubics(flat: readonly number[]): Cubics {
  const n = flat.length / 2;
  const x = (i: number) => flat[2 * (((i % n) + n) % n)]!;
  const y = (i: number) => flat[2 * (((i % n) + n) % n) + 1]!;
  const mx = (i: number) => (x(i) + x(i + 1)) / 2;
  const my = (i: number) => (y(i) + y(i + 1)) / 2;
  let cx = mx(0);
  let cy = my(0);
  const out: Cubics = { start: [cx, cy], segments: [] };
  for (let i = 1; i <= n; i++) {
    const px = x(i);
    const py = y(i);
    const nx = mx(i);
    const ny = my(i);
    out.segments.push([
      cx + (2 / 3) * (px - cx),
      cy + (2 / 3) * (py - cy),
      nx + (2 / 3) * (px - nx),
      ny + (2 / 3) * (py - ny),
      nx,
      ny,
    ]);
    cx = nx;
    cy = ny;
  }
  return out;
}

export function ringPath(flat: readonly number[]): string {
  const { start, segments } = ringCubics(flat);
  let d = `M${fmt(start[0])} ${fmt(start[1])}`;
  for (const s of segments) d += `C${s.map(fmt).join(' ')}`;
  return d + 'Z';
}
