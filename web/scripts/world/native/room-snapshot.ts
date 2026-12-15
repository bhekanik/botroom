import type { BotPose, World } from '../../../src/world/sim';
import type { SceneSize } from '../../../src/world/scene';
import type { Activity, Body, Point } from '../../../src/world/world-state';
import { randomState } from './tracked-random';

const point = (p: Point | null | undefined) => (p ? [p.x, p.d] : null);

function activity(p: Activity | null) {
  if (!p) return null;
  return {
    kind: p.kind,
    spot: p.spot,
    at: point(p.at),
    host: p.host,
    dur: p.dur,
    since: p.since,
    until: p.until,
    giveUpAt: p.giveUpAt,
  };
}

function body(b: Body) {
  return {
    id: b.id,
    rand: randomState(b),
    state: b.state,
    with: b.with,
    since: b.since,
    x: b.x,
    d: b.d,
    dir: b.dir,
    hop: b.hop
      ? { from: point(b.hop.from), to: point(b.hop.to), start: b.hop.start, dur: b.hop.dur }
      : null,
    landed: b.landed,
    anchor: point(b.anchor),
    pastime: activity(b.pastime),
    lastPastime: b.lastPastime,
    departAt: b.departAt,
    walk: b.walk ? { goal: point(b.walk.goal), hops: b.walk.hops } : null,
    seat: b.seat ? { zone: b.seat.zone, index: b.seat.index } : null,
    blockedSince: b.blockedSince,
    retryAt: b.retryAt,
    route: b.route
      ? { goal: point(b.route.goal), points: b.route.points.map(point), next: b.route.next }
      : null,
    progress: b.progress
      ? { goal: point(b.progress.goal), best: b.progress.best, at: b.progress.at }
      : null,
    makeWay: b.makeWay
      ? { for: b.makeWay.for, at: point(b.makeWay.at), until: b.makeWay.until }
      : null,
  };
}

export function snapshot(world: World, size: SceneSize) {
  return {
    size,
    still: world.still,
    opening: world.opening ?? false,
    lights: { ...world.lights },
    arranged: world.arrangedFor.key,
    goals: [...world.goals].map(([id, p]) => [id, point(p)]),
    bodies: [...world.bodies.values()].map(body),
  };
}

export function pose(p: BotPose) {
  return {
    id: p.id,
    state: p.state,
    x: p.x,
    d: p.d,
    lift: p.lift,
    sx: p.sx,
    sy: p.sy,
    dir: p.dir,
    look: p.look,
    moving: p.moving,
    settled: p.settled,
    partner: p.partner,
    seat: p.seat ? { zone: p.seat.zone, ...p.seat.seat } : null,
    pastime: p.pastime,
    raise: p.raise,
  };
}

export function finite(_key: string, value: unknown) {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    if (Number.isNaN(value)) throw new Error('NaN in a room fixture');
    return value > 0 ? 'Infinity' : '-Infinity';
  }
  return value;
}
