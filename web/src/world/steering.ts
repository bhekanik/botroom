import {
  ARRIVED,
  blockedAt,
  CLEARANCE,
  clamp,
  distance,
  HOP,
  inRect,
  lerp,
  MAKE_WAY_MS,
  seated,
  segmentDistance,
  type Body,
  type Point,
  type World,
} from './world-state';

type Obstacle = { a: Point; b: Point; floor: number };

export function obstaclesFor(world: World, self: string, from: Point, radius: number): Obstacle[] {
  const out: Obstacle[] = [];
  for (const other of world.bodies.values()) {
    if (other.id === self) continue;
    const a = other.hop ? other.hop.from : { x: other.x, d: other.d };
    const b = other.hop ? other.hop.to : a;
    const start = segmentDistance(world.layout, from, a, b);
    out.push({ a, b, floor: start < radius ? start - 1e-9 : radius });
  }
  return out;
}

export function clearAt(
  world: World,
  p: Point,
  obstacles: readonly Obstacle[],
  self: Body | null,
): boolean {
  if (blockedAt(world, p, world.layout.gap * 0.15, self)) return false;
  for (const o of obstacles) if (segmentDistance(world.layout, p, o.a, o.b) < o.floor) return false;
  return true;
}

export function segmentClear(
  world: World,
  from: Point,
  to: Point,
  obstacles: readonly Obstacle[],
  self: Body | null,
): boolean {
  const len = distance(world.layout, from, to);
  const steps = Math.max(1, Math.ceil(len / (world.layout.gap * 0.2)));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (!clearAt(world, { x: lerp(from.x, to.x, t), d: lerp(from.d, to.d, t) }, obstacles, self))
      return false;
  }
  return true;
}

export function planHop(
  world: World,
  body: Body | { id: string; x: number; d: number },
  goal: Point,
  reach = HOP,
): Point | null {
  const { layout } = world;
  const known = world.bodies.get(body.id);
  const self = known ?? null;
  const radius = layout.gap * CLEARANCE;
  const from = { x: body.x, d: body.d };
  const obstacles = obstaclesFor(world, body.id, from, radius);
  const dist = distance(layout, from, goal);
  const toward = (target: Point) => {
    const far = distance(layout, from, target);
    if (far <= reach) return target;
    const t = reach / far;
    return { x: lerp(from.x, target.x, t), d: lerp(from.d, target.d, t) };
  };

  if (!clearAt(world, goal, obstacles, self) && dist > ARRIVED) {
    return null;
  }
  if (segmentClear(world, from, goal, obstacles, self)) {
    if (known) known.route = null;
    return toward(goal);
  }

  const kept =
    known?.route && distance(layout, known.route.goal, goal) < ARRIVED ? known.route : null;
  const along = kept ? stepAlong(world, from, kept, obstacles, self, reach) : null;
  if (along) return along;
  const path = gridPath(world, from, goal, obstacles, self);
  const route = path ? { goal: { ...goal }, points: path, next: 1 } : null;
  if (known) known.route = route;
  return route ? stepAlong(world, from, route, obstacles, self, reach) : null;
}

export function stepAlong(
  world: World,
  from: Point,
  route: { points: Point[]; next: number },
  obstacles: readonly Obstacle[],
  self: Body | null,
  reach: number,
): Point | null {
  const { layout } = world;
  const samples: { p: Point; index: number }[] = [];
  for (let i = Math.max(1, route.next); i < route.points.length; i++) {
    const a = i === Math.max(1, route.next) ? from : route.points[i - 1]!,
      b = route.points[i]!;
    for (let k = 1; k <= 4; k++)
      samples.push({
        p: { x: lerp(a.x, b.x, k / 4), d: lerp(a.d, b.d, k / 4) },
        index: k === 4 ? i + 1 : i,
      });
  }
  let best: { p: Point; index: number } | null = null;
  for (const sample of samples) {
    const far = distance(layout, from, sample.p);
    if (far > reach * 1.001) break;
    if (far > reach * 0.15 && segmentClear(world, from, sample.p, obstacles, self)) best = sample;
  }
  if (best) {
    route.next = best.index;
    return best.p;
  }
  const first = samples[0]?.p;
  if (!first) return null;
  const short = { x: lerp(from.x, first.x, 0.5), d: lerp(from.d, first.d, 0.5) };
  return distance(layout, from, short) > ARRIVED * 0.5 &&
    segmentClear(world, from, short, obstacles, self)
    ? short
    : null;
}

export function gridPath(
  world: World,
  from: Point,
  goal: Point,
  obstacles: readonly Obstacle[],
  self: Body | null,
): Point[] | null {
  const { layout } = world;
  const b = layout.bounds;
  const cell = layout.gap / 4;
  const cellD = cell / layout.aspect;
  const cols = Math.max(2, Math.ceil((b.x1 - b.x0) / cell) + 1);
  const rows = Math.max(2, Math.ceil((b.d1 - b.d0) / cellD) + 1);
  const at = (i: number, j: number): Point => ({
    x: Math.min(b.x1, b.x0 + i * cell),
    d: Math.min(b.d1, b.d0 + j * cellD),
  });
  const index = (p: Point) =>
    [
      clamp(Math.round((p.x - b.x0) / cell), 0, cols - 1),
      clamp(Math.round((p.d - b.d0) / cellD), 0, rows - 1),
    ] as const;
  const [si, sj] = index(from);
  const [gi, gj] = index(goal);
  const free = new Map<number, boolean>();
  const isFree = (i: number, j: number) => {
    const key = j * cols + i;
    if ((i === si && j === sj) || (i === gi && j === gj)) return true;
    let value = free.get(key);
    if (value === undefined) {
      value = clearAt(world, at(i, j), obstacles, self);
      free.set(key, value);
    }
    return value;
  };
  const start = sj * cols + si;
  const target = gj * cols + gi;
  const g = new Map<number, number>([[start, 0]]);
  const came = new Map<number, number>();
  const open = new MinHeap();
  open.push(start, 0);
  const h = (i: number, j: number) => {
    const dx = Math.abs(i - gi),
      dy = Math.abs(j - gj);
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
  };
  const closed = new Set<number>();
  while (open.size) {
    const key = open.pop();
    if (key === target) {
      const cells = [key];
      let cur = key;
      while (came.has(cur)) {
        cur = came.get(cur)!;
        cells.push(cur);
      }
      cells.reverse();
      const points = cells.map((c) => at(c % cols, Math.floor(c / cols)));
      points[0] = from;
      points[points.length - 1] = goal;
      return points;
    }
    if (closed.has(key)) continue;
    closed.add(key);
    const ci = key % cols;
    const cj = Math.floor(key / cols);
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        if (!di && !dj) continue;
        const ni = ci + di,
          nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows || !isFree(ni, nj)) continue;
        if (di && dj && (!isFree(ci + di, cj) || !isFree(ci, cj + dj))) continue;
        const nk = nj * cols + ni;
        const cost = g.get(key)! + (di && dj ? Math.SQRT2 : 1);
        if (cost >= (g.get(nk) ?? Infinity)) continue;
        g.set(nk, cost);
        came.set(nk, key);
        open.push(nk, cost + h(ni, nj));
      }
    }
  }
  return null;
}

class MinHeap {
  private keys: number[] = [];
  private costs: number[] = [];
  get size() {
    return this.keys.length;
  }
  push(key: number, cost: number) {
    const { keys, costs } = this;
    let i = keys.length;
    keys.push(key);
    costs.push(cost);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (costs[parent]! <= cost) break;
      keys[i] = keys[parent]!;
      costs[i] = costs[parent]!;
      i = parent;
    }
    keys[i] = key;
    costs[i] = cost;
  }
  pop(): number {
    const { keys, costs } = this;
    const top = keys[0]!;
    const lastKey = keys.pop()!;
    const lastCost = costs.pop()!;
    const n = keys.length;
    if (n) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && costs[r]! < costs[l]! ? r : l;
        if (costs[c]! >= lastCost) break;
        keys[i] = keys[c]!;
        costs[i] = costs[c]!;
        i = c;
      }
      keys[i] = lastKey;
      costs[i] = lastCost;
    }
    return top;
  }
}

export function yieldHop(world: World, body: Body, making?: Body): Point | null {
  const { layout } = world;
  const obstacles = obstaclesFor(world, body.id, body, layout.gap * CLEARANCE);
  const way = making ? wayOf(world, making) : null;
  let best: Point | null = null;
  let bestScore = -Infinity;
  const start = body.rand() * Math.PI * 2;
  for (let k = 0; k < 8; k++) {
    const angle = start + (k * Math.PI) / 4;
    const p = {
      x: body.x + Math.cos(angle) * HOP,
      d: body.d + (Math.sin(angle) * HOP) / layout.aspect,
    };
    if (!inRect(layout.bounds, p)) continue;
    if (!segmentClear(world, body, p, obstacles, body)) continue;
    let room = Infinity;
    for (const o of obstacles) room = Math.min(room, segmentDistance(layout, p, o.a, o.b));
    let off = 0;
    if (way) {
      off = Infinity;
      for (let i = 1; i < way.length; i++)
        off = Math.min(off, segmentDistance(layout, p, way[i - 1]!, way[i]!));
    }
    const score = Math.min(off, layout.gap * CLEARANCE * 1.5) * 4 + room;
    if (score > bestScore) {
      best = p;
      bestScore = score;
    }
  }
  return best;
}

export function offTheWay(world: World, body: Body, other: Body): Point | null {
  const { layout } = world;
  const way = wayOf(world, other);
  const radius = layout.gap * CLEARANCE;
  const off = (p: Point) => {
    let far = distance(layout, p, way[way.length - 1]!);
    for (let i = 1; i < way.length; i++)
      far = Math.min(far, segmentDistance(layout, p, way[i - 1]!, way[i]!));
    return far;
  };
  if (off(body) >= radius * 1.5) return null;
  const b = layout.bounds;
  const cell = layout.gap / 4;
  const cellD = cell / layout.aspect;
  const cols = Math.max(2, Math.ceil((b.x1 - b.x0) / cell) + 1);
  const rows = Math.max(2, Math.ceil((b.d1 - b.d0) / cellD) + 1);
  const at = (key: number): Point => ({
    x: Math.min(b.x1, b.x0 + (key % cols) * cell),
    d: Math.min(b.d1, b.d0 + Math.floor(key / cols) * cellD),
  });
  const start =
    clamp(Math.round((body.d - b.d0) / cellD), 0, rows - 1) * cols +
    clamp(Math.round((body.x - b.x0) / cell), 0, cols - 1);
  const obstacles = obstaclesFor(world, body.id, body, radius);
  const seen = new Set([start]);
  const queue = [start];
  for (let q = 0; q < queue.length && q < 800; q++) {
    const key = queue[q]!;
    const p = at(key);
    if (key !== start && off(p) >= radius * 1.3) return p;
    const ci = key % cols,
      cj = Math.floor(key / cols);
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const ni = ci + di,
        nj = cj + dj;
      if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
      const nk = nj * cols + ni;
      if (seen.has(nk)) continue;
      seen.add(nk);
      if (clearAt(world, at(nk), obstacles, body)) queue.push(nk);
    }
  }
  return null;
}

export function askToMakeWay(world: World, body: Body, now: number): boolean {
  const { layout } = world;
  let asked = false;
  for (const other of world.bodies.values()) {
    if (
      other.id === body.id ||
      other.hop ||
      other.makeWay ||
      seated(world, other) ||
      other.pastime?.spot ||
      body.makeWay?.for === other.id
    )
      continue;
    const goal = world.goals.get(other.id);
    if (
      !goal ||
      distance(layout, other, goal) >= ARRIVED ||
      distance(layout, body, other) > layout.gap * CLEARANCE * 4
    )
      continue;
    const spot = offTheWay(world, other, body);
    if (!spot) continue;
    other.makeWay = { for: body.id, at: spot, until: now + MAKE_WAY_MS };
    other.departAt = now;
    asked = true;
  }
  return asked;
}

export function wayOf(world: World, body: Body): Point[] {
  const goal = world.goals.get(body.id) ?? body;
  const from = body.hop ? body.hop.to : { x: body.x, d: body.d };
  if (body.route && distance(world.layout, body.route.goal, goal) < ARRIVED)
    return [from, ...body.route.points.slice(Math.max(1, body.route.next))];
  return gridPath(world, from, goal, [], body) ?? [from, goal];
}

export function rightOfWay(world: World, body: Body): Body | undefined {
  const { layout } = world;
  let best: Body | undefined;
  let bestFar = layout.gap * CLEARANCE * 3;
  for (const other of world.bodies.values()) {
    if (other.id >= body.id) continue;
    const goal = world.goals.get(other.id);
    if (!goal || (!other.hop && distance(layout, other, goal) < ARRIVED)) continue;
    const far = distance(layout, body, other);
    if (far < bestFar) {
      best = other;
      bestFar = far;
    }
  }
  return best;
}

export function easedReach(hops: number, remaining: number): number {
  const start = hops === 0 ? 0.5 : hops === 1 ? 0.75 : 1;
  const end = remaining < HOP * 1.6 ? Math.max(0.5, (remaining * 0.6) / HOP) : 1;
  return HOP * Math.min(start, end);
}
