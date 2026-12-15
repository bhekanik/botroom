import type { ActivityState } from '@/faces';

import type { Behaviour, Zone } from './behaviour';
import type { Pastime } from './pastime';

export type Rect = {
  x0: number;
  x1: number;
  d0: number;
  d1: number;
  spot?: string;
};
export type Point = { x: number; d: number };

export const SEAT_ZONES = ['work', 'lounge', 'nook', 'edge'] as const;
export type SeatZone = (typeof SEAT_ZONES)[number];

export type Seat = Point & {
  row: number;
  raise: number;
};

export type FurnitureRow = { d: number; x0: number; x1: number; seats: number };

export type Spot = Point & {
  id: string;
  pastime: Exclude<Pastime, 'chat'>;
  dir: 1 | -1;
  raise: number;
};

export type Arrangement = {
  seats: Record<SeatZone, Seat[]>;
  rows: Record<SeatZone, FurnitureRow[]>;
  blocked: Rect[];
  spots: Spot[];
  lamp?: Point;
};

export type Layout = {
  bounds: Rect;
  floor: Rect;
  aspect: number;
  gap: number;
  facing?: Partial<Record<Zone, 1 | -1>>;
  arrange(counts: Record<SeatZone, number>): Arrangement;
};

export type WorldBotInput = { id: string; state: ActivityState; with?: string | null };

export type Look = 'travel' | 'viewer' | 'side' | 'work' | 'up' | 'down';

export type BotPose = {
  id: string;
  state: ActivityState;
  behaviour: Behaviour;
  x: number;
  d: number;
  lift: number;
  sx: number;
  sy: number;
  dir: 1 | -1;
  look: Look;
  moving: boolean;
  settled: boolean;
  partner: string | null;
  seat: { zone: SeatZone; seat: Seat } | null;
  pastime: Pastime | 'lamp' | null;
  raise: number;
};

export type Hop = { from: Point; to: Point; start: number; dur: number };

export type Activity = {
  kind: Pastime | 'lamp';
  spot: string | null;
  at: Point;
  host: string | null;
  dur: number;
  since: number;
  until: number;
  giveUpAt: number;
};

export type Chatting = Body & { pastime: Activity };
export const chattingWith =
  (host: string) =>
  (body: Body): body is Chatting =>
    body.pastime?.kind === 'chat' && body.pastime.host === host;

export type Body = {
  id: string;
  rand: () => number;
  state: ActivityState;
  with: string | null;
  since: number;
  x: number;
  d: number;
  dir: 1 | -1;
  hop: Hop | null;
  landed: number;
  anchor: Point | null;
  pastime: Activity | null;
  lastPastime: Pastime | null;
  departAt: number;
  walk: { goal: Point; hops: number } | null;
  seat: { zone: SeatZone; index: number } | null;
  blockedSince: number | null;
  retryAt: number;
  route: { goal: Point; points: Point[]; next: number } | null;
  progress: { goal: Point; best: number; at: number } | null;
  makeWay: { for: string; at: Point; until: number } | null;
};

export type World = {
  layout: Layout;
  bodies: Map<string, Body>;
  still: boolean;
  goals: Map<string, Point>;
  arrangement: Arrangement;
  arrangedFor: { layout: Layout; key: string };
  opening?: boolean;
  lights: { want: boolean; on: boolean; since: number };
};

export const HOP = 0.045;
export const HOP_MS = 560;
export const REST_MS = 210;
export const LAND_MS = 150;
export const ARRIVED = 0.004;
export const PAUSE_MS = 600;
export const CLEARANCE = 0.72;
export const HIT_RADIUS = 0.34;
export const GIVE_UP_MS = 60_000;
export const RETRY_MS = 220;
export const YIELD_AFTER_MS = 1200;
export const STALL_MS = 3500;
export const MAKE_WAY_MS = 8000;

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function distance(layout: Layout, a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, (a.d - b.d) * layout.aspect);
}

export function segmentDistance(layout: Layout, p: Point, a: Point, b: Point): number {
  const k = layout.aspect;
  const ax = a.x,
    ay = a.d * k,
    bx = b.x,
    by = b.d * k,
    px = p.x,
    py = p.d * k;
  const dx = bx - ax,
    dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / len, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function inRect(rect: Rect, p: Point, marginX = 0, marginD = 0): boolean {
  return (
    p.x > rect.x0 - marginX &&
    p.x < rect.x1 + marginX &&
    p.d > rect.d0 - marginD &&
    p.d < rect.d1 + marginD
  );
}

export const NO_COUNTS: Record<SeatZone, number> = { work: 0, lounge: 0, nook: 0, edge: 0 };

export function blockedAt(world: World, p: Point, margin: number, self?: Body | null): boolean {
  const k = world.layout.aspect;
  return world.arrangement.blocked.some(
    (rect) => inRect(rect, p, margin, margin / k) && !passable(rect, self),
  );
}

export function passable(rect: Rect, self?: Body | null): boolean {
  if (!self) return false;
  return (!!rect.spot && self.pastime?.spot === rect.spot) || inRect(rect, self);
}

export function freeSpot(world: World, rect: Rect, rand: () => number, self?: string): Point {
  const gap = world.layout.gap;
  let best: Point | null = null;
  let bestRoom = -Infinity;
  for (let i = 0; i < 30; i++) {
    const p = { x: lerp(rect.x0, rect.x1, rand()), d: lerp(rect.d0, rect.d1, rand()) };
    if (blockedAt(world, p, gap * 0.6)) continue;
    const room = roomAt(world, p, self);
    if (room > bestRoom) {
      best = p;
      bestRoom = room;
    }
    if (room >= gap * 1.6) break;
  }
  return best ?? { x: (rect.x0 + rect.x1) / 2, d: (rect.d0 + rect.d1) / 2 };
}

export function roomAt(world: World, p: Point, self?: string): number {
  let room = Infinity;
  for (const other of world.bodies.values()) {
    if (other.id === self) continue;
    room = Math.min(
      room,
      distance(world.layout, p, world.goals.get(other.id) ?? other),
      distance(world.layout, p, other),
    );
  }
  for (const zone of SEAT_ZONES)
    for (const seat of world.arrangement.seats[zone])
      room = Math.min(room, distance(world.layout, p, seat) * 1.2);
  for (const spot of world.arrangement.spots)
    room = Math.min(room, distance(world.layout, p, spot) * 1.2);
  return room;
}

export function guestsOf(world: World, host: string): Chatting[] {
  return [...world.bodies.values()]
    .filter(chattingWith(host))
    .filter((b) => b.id !== host)
    .sort((a, b) => a.id.localeCompare(b.id));
}

export const seated = (world: World, body: Body) =>
  !!body.seat && !!world.arrangement.seats[body.seat.zone][body.seat.index];

export function nearestOpen(world: World, target: Point, self: string): Point | null {
  const { layout } = world;
  const f = layout.floor;
  const step = layout.gap / 2;
  let best: Point | null = null;
  let bestFar = Infinity;
  for (let x = f.x0; x <= f.x1; x += step) {
    for (let d = f.d0; d <= f.d1; d += step / layout.aspect) {
      const p = { x, d };
      const far = distance(layout, p, target);
      if (far >= bestFar || blockedAt(world, p, layout.gap * 0.6)) continue;
      if (roomAt(world, p, self) < layout.gap) continue;
      best = p;
      bestFar = far;
    }
  }
  return best;
}
