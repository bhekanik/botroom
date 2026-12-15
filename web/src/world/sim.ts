import { fnv1a } from '@/faces';
import { mulberry32 } from '@/lib';

import { BEHAVIOUR } from './behaviour';
import { lightsWake, tendLights } from './lights';
import { endPastime, arrive, startPastime } from './pastime';
import { askToMakeWay, easedReach, offTheWay, planHop, rightOfWay, yieldHop } from './steering';
import {
  ARRIVED,
  blockedAt,
  clamp,
  distance,
  freeSpot,
  guestsOf,
  inRect,
  LAND_MS,
  MAKE_WAY_MS,
  nearestOpen,
  NO_COUNTS,
  PAUSE_MS,
  REST_MS,
  RETRY_MS,
  SEAT_ZONES,
  seated,
  STALL_MS,
  YIELD_AFTER_MS,
  HOP,
  HOP_MS,
  type Body,
  type Layout,
  type Point,
  type SeatZone,
  type World,
  type WorldBotInput,
} from './world-state';

export {
  CLEARANCE,
  distance,
  HIT_RADIUS,
  HOP,
  HOP_MS,
  REST_MS,
  SEAT_ZONES,
  type Arrangement,
  type BotPose,
  type FurnitureRow,
  type Layout,
  type Look,
  type Point,
  type Rect,
  type Seat,
  type SeatZone,
  type Spot,
  type World,
  type WorldBotInput,
} from './world-state';
export { mulberry32 } from '@/lib';
export { planHop } from './steering';
export { LAMP_MS, LIGHTS_ALONE_MS, setLights } from './lights';
export { poses, positionAt } from './pose';

export function createWorld(
  layout: Layout,
  bots: readonly WorldBotInput[],
  now: number,
  options: { still?: boolean; lights?: boolean } = {},
): World {
  const lit = options.lights ?? false;
  const world: World = {
    layout,
    bodies: new Map(),
    still: options.still ?? false,
    goals: new Map(),
    arrangement: layout.arrange(NO_COUNTS),
    arrangedFor: { layout, key: '' },
    lights: { want: lit, on: lit, since: -Infinity },
  };
  for (const bot of bots) addBody(world, bot, now);
  world.opening = true;
  step(world, now);
  world.opening = false;
  for (const body of world.bodies.values()) {
    const goal = world.goals.get(body.id)!;
    body.x = goal.x;
    body.d = goal.d;
    body.hop = null;
    body.departAt = -Infinity;
    body.walk = null;
    const p = body.pastime;
    if (p) {
      p.since = -Infinity;
      p.until = now + Math.min(p.dur, FIRST_STAY_MS + body.rand() * FIRST_STAY_SPREAD_MS);
    }
  }
  for (const body of world.bodies.values()) {
    const p = body.pastime;
    const host = p?.kind === 'chat' && p.host ? world.bodies.get(p.host)?.pastime : null;
    if (p && host) p.until = host.until;
  }
  return world;
}

const FIRST_STAY_MS = 6000;
const FIRST_STAY_SPREAD_MS = 40_000;

function addBody(world: World, bot: WorldBotInput, now: number) {
  const rand = mulberry32(fnv1a(bot.id));
  const start = freeSpot(world, world.layout.floor, rand);
  const body: Body = {
    id: bot.id,
    rand,
    state: bot.state,
    with: bot.with ?? null,
    since: now,
    x: start.x,
    d: start.d,
    dir: rand() < 0.5 ? -1 : 1,
    hop: null,
    landed: -Infinity,
    anchor: null,
    pastime: null,
    lastPastime: null,
    departAt: -Infinity,
    walk: null,
    seat: null,
    blockedSince: null,
    retryAt: -Infinity,
    route: null,
    progress: null,
    makeWay: null,
  };
  if (BEHAVIOUR[bot.state].zone === 'here') body.anchor = hereAnchor(world, body);
  world.bodies.set(bot.id, body);
}

export function syncBots(world: World, bots: readonly WorldBotInput[], now: number) {
  const seen = new Set<string>();
  for (const bot of bots) {
    seen.add(bot.id);
    const body = world.bodies.get(bot.id);
    if (!body) {
      addBody(world, bot, now);
      continue;
    }
    const nextWith = bot.with && bot.with !== bot.id ? bot.with : null;
    if (body.state === bot.state && body.with === nextWith) continue;
    const before = BEHAVIOUR[body.state];
    body.state = bot.state;
    body.with = nextWith;
    body.since = now;
    body.blockedSince = null;
    body.route = null;
    body.progress = null;
    const behaviour = BEHAVIOUR[bot.state];
    body.anchor = behaviour.zone === 'here' ? hereAnchor(world, body) : null;
    if (!behaviour.wanders || !before.wanders) endPastime(world, body, now);
    if (!world.still) body.departAt = now + PAUSE_MS * (1 + body.rand());
  }
  for (const id of [...world.bodies.keys()]) {
    if (seen.has(id)) continue;
    endPastime(world, world.bodies.get(id)!, now);
    world.bodies.delete(id);
    world.goals.delete(id);
  }
  if (world.still) step(world, now);
}

function hereAnchor(world: World, body: Body): Point {
  const at = body.hop ? { ...body.hop.to } : { x: body.x, d: body.d };
  if (!BEHAVIOUR[body.state].attention || at.d >= world.layout.floor.d0) return at;
  return nearestOpen(world, { x: at.x, d: world.layout.floor.d0 }, body.id) ?? at;
}

function seatZoneOf(world: World, body: Body): SeatZone | null {
  const zone = BEHAVIOUR[body.state].zone;
  if (zone === 'here' || zone === 'floor') return null;
  if (body.with && world.bodies.has(body.with)) return null;
  return zone;
}

function assignSeats(world: World) {
  const taken: Record<SeatZone, Set<number>> = {
    work: new Set(),
    lounge: new Set(),
    nook: new Set(),
    edge: new Set(),
  };
  const bodies = [...world.bodies.values()].sort((a, b) => a.id.localeCompare(b.id));
  for (const body of bodies) {
    const zone = seatZoneOf(world, body);
    if (!zone || body.seat?.zone !== zone || taken[zone].has(body.seat.index)) body.seat = null;
    else taken[zone].add(body.seat.index);
  }
  for (const body of bodies) {
    const zone = seatZoneOf(world, body);
    if (!zone || body.seat) continue;
    let index = 0;
    while (taken[zone].has(index)) index++;
    taken[zone].add(index);
    body.seat = { zone, index };
  }
  const counts = { ...NO_COUNTS };
  for (const zone of SEAT_ZONES) counts[zone] = taken[zone].size ? Math.max(...taken[zone]) + 1 : 0;
  const key = SEAT_ZONES.map((zone) => counts[zone]).join(',');
  if (world.arrangedFor.layout !== world.layout || world.arrangedFor.key !== key) {
    world.arrangement = world.layout.arrange(counts);
    world.arrangedFor = { layout: world.layout, key };
  }
}

function beside(world: World, body: Body, partner: Point & { id: string }, spacing = 1.05): Point {
  const b = world.layout.bounds;
  const offset = world.layout.gap * spacing;
  const preferred = body.x >= partner.x ? 1 : -1;
  let best: Point | null = null;
  let bestRoom = -Infinity;
  for (const side of [preferred, -preferred]) {
    const x = partner.x + side * offset;
    if (x < b.x0 || x > b.x1) continue;
    const spot = { x, d: partner.d };
    if (blockedAt(world, spot, world.layout.gap * 0.15)) continue;
    let room = Infinity;
    for (const [id, other] of world.goals) {
      if (id === body.id || id === partner.id) continue;
      room = Math.min(room, distance(world.layout, spot, other));
    }
    if (room > bestRoom + (best ? world.layout.gap * 0.25 : 0)) {
      best = spot;
      bestRoom = room;
    }
  }
  return best ?? { x: clamp(partner.x + preferred * offset, b.x0, b.x1), d: partner.d };
}

function goalFor(world: World, body: Body): Point {
  const behaviour = BEHAVIOUR[body.state];
  const mate = body.with ? world.bodies.get(body.with) : undefined;
  if (mate)
    return beside(world, body, {
      ...(world.goals.get(mate.id) ?? { x: mate.x, d: mate.d }),
      id: mate.id,
    });
  if (behaviour.zone === 'here') return body.anchor ?? { x: body.x, d: body.d };
  if (behaviour.zone === 'floor') {
    const p = body.pastime;
    if (!p) return { x: body.x, d: body.d };
    const host =
      p.kind === 'chat' && p.host && p.host !== body.id ? world.bodies.get(p.host) : undefined;
    return host ? chatPlace(world, body, host) : p.at;
  }
  const seat = body.seat ? world.arrangement.seats[body.seat.zone][body.seat.index] : undefined;
  if (seat) return { x: seat.x, d: seat.d };
  body.anchor ??= freeSpot(world, world.layout.floor, body.rand, body.id);
  return body.anchor;
}

function chatPlace(world: World, body: Body, host: Body): Point {
  const hostAt = { x: host.x, d: host.d, id: host.id };
  const guests = guestsOf(world, host.id);
  const first = guests[0];
  if (!first || first.id === body.id) return beside(world, body, hostAt);
  const firstAt = world.goals.get(first.id) ?? first;
  const side = firstAt.x >= host.x ? -1 : 1;
  const { layout } = world;
  const offset = layout.gap * 1.05;
  const across = { x: host.x + side * offset, d: host.d };
  if (inRect(layout.bounds, across) && !blockedAt(world, across, layout.gap * 0.15)) return across;
  const d = host.d + (offset * 0.9) / layout.aspect;
  return {
    x: host.x - side * offset * 0.5,
    d: d <= layout.bounds.d1 ? d : host.d - (offset * 0.9) / layout.aspect,
  };
}

function mobility(world: World, body: Body): number {
  const behaviour = BEHAVIOUR[body.state];
  if (behaviour.zone === 'here') return 0.15;
  if (body.with) return 0.6;
  if (behaviour.wanders) {
    const p = body.pastime;
    if (!p) return 1;
    if (p.spot) return 0.02;
    return p.kind === 'chat' ? (p.host === body.id ? 0.3 : 0.6) : 0.5;
  }
  return seated(world, body) ? 0.02 : 0.6;
}

function space(world: World, goals: Map<string, Point>) {
  const { layout } = world;
  const ids = [...goals.keys()].sort();
  const b = layout.bounds;
  const keep = (p: Point) => {
    p.x = clamp(p.x, b.x0, b.x1);
    p.d = clamp(p.d, b.d0, b.d1);
  };
  for (let pass = 0; pass < 10; pass++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = goals.get(ids[i]!)!;
        const c = goals.get(ids[j]!)!;
        let dx = c.x - a.x;
        let dy = (c.d - a.d) * layout.aspect;
        let dist = Math.hypot(dx, dy);
        if (dist >= layout.gap) continue;
        if (dist < 1e-6) {
          dx = 1;
          dy = 0;
          dist = 1;
        }
        const overlap = layout.gap - Math.min(dist, layout.gap);
        const wa = mobility(world, world.bodies.get(ids[i]!)!);
        const wc = mobility(world, world.bodies.get(ids[j]!)!);
        const share = wa + wc;
        const ux = dx / dist;
        const uy = dy / dist;
        a.x -= ux * overlap * (wa / share);
        a.d -= (uy * overlap * (wa / share)) / layout.aspect;
        c.x += ux * overlap * (wc / share);
        c.d += (uy * overlap * (wc / share)) / layout.aspect;
        keep(a);
        keep(c);
        moved = true;
      }
    }
    if (!moved) break;
  }
  for (const id of ids) {
    const body = world.bodies.get(id)!;
    if (seated(world, body) || body.pastime?.spot) continue;
    const p = goals.get(id)!;
    for (const rect of world.arrangement.blocked) {
      const mx = layout.gap * 0.3;
      if (rect.spot || !inRect(rect, p, mx, mx / layout.aspect)) continue;
      p.d =
        p.d < (rect.d0 + rect.d1) / 2 ? rect.d0 - mx / layout.aspect : rect.d1 + mx / layout.aspect;
      keep(p);
    }
  }
}

export function step(world: World, now: number) {
  const { layout } = world;
  assignSeats(world);

  for (const body of world.bodies.values()) {
    if (!BEHAVIOUR[body.state].wanders || body.hop) continue;
    const p = body.pastime;
    if (p && p.until === Infinity) {
      const goal = world.goals.get(body.id);
      if (
        goal &&
        distance(layout, body, goal) < ARRIVED &&
        (p.kind !== 'chat' || p.host !== body.id)
      )
        arrive(world, p, now);
      else if (now >= p.giveUpAt) endPastime(world, body, now);
    }
    if (world.still ? !body.pastime : !body.pastime || now >= body.pastime.until)
      startPastime(world, body, now);
  }
  tendLights(world, now);

  const goals = new Map<string, Point>();
  const rank = (b: Body) =>
    b.with ? 2 : b.pastime?.kind === 'chat' && b.pastime.host !== b.id ? 1 : 0;
  const ordered = [...world.bodies.values()].sort(
    (a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id),
  );
  for (const body of ordered) {
    const goal = goalFor(world, body);
    goals.set(body.id, { x: goal.x, d: goal.d });
    world.goals.set(body.id, goals.get(body.id)!);
  }
  space(world, goals);
  world.goals = goals;

  for (const body of world.bodies.values()) {
    if (world.still) {
      const goal = goals.get(body.id)!;
      body.x = goal.x;
      body.d = goal.d;
      body.hop = null;
      continue;
    }
    if (body.hop && now >= body.hop.start + body.hop.dur) {
      body.x = body.hop.to.x;
      body.d = body.hop.to.d;
      body.hop = null;
      body.landed = now;
    }
  }
  if (world.still) return;

  for (const body of [...world.bodies.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    if (body.hop) continue;
    if (body.makeWay) {
      const other = world.bodies.get(body.makeWay.for);
      const otherGoal = other && goals.get(other.id);
      const through =
        !other || !otherGoal || (!other.hop && distance(layout, other, otherGoal) < ARRIVED);
      if (through || now >= body.makeWay.until) body.makeWay = null;
    }
    const goal = body.makeWay?.at ?? goals.get(body.id)!;
    const dist = distance(layout, body, goal);
    if (dist < ARRIVED) {
      body.blockedSince = null;
      continue;
    }
    if (now < body.landed + REST_MS || now < body.retryAt || now < body.departAt) continue;
    if (!body.walk || distance(layout, body.walk.goal, goal) > layout.gap * 0.5)
      body.walk = { goal: { ...goal }, hops: 0 };
    const reach = easedReach(body.walk.hops, dist);
    if (
      !body.progress ||
      distance(layout, body.progress.goal, goal) > layout.gap * 0.5 ||
      dist < body.progress.best - layout.gap * 0.1
    ) {
      body.progress = { goal: { ...goal }, best: dist, at: now };
    } else if (now - body.progress.at > STALL_MS) {
      body.progress = { goal: { ...goal }, best: dist, at: now };
      body.route = null;
      body.blockedSince = now - YIELD_AFTER_MS;
    }
    let to =
      body.blockedSince !== null && now - body.blockedSince >= YIELD_AFTER_MS
        ? null
        : planHop(world, body, goal, reach);
    if (!to) {
      body.blockedSince ??= now;
      if (now - body.blockedSince >= YIELD_AFTER_MS) {
        const ahead = body.makeWay ? undefined : rightOfWay(world, body);
        const priority = ahead?.makeWay?.for === body.id ? undefined : ahead;
        const spot = priority ? offTheWay(world, body, priority) : null;
        if (priority && spot) {
          body.makeWay = { for: priority.id, at: spot, until: now + MAKE_WAY_MS };
          body.route = null;
          body.blockedSince = null;
          body.progress = null;
          continue;
        }
        const asked = askToMakeWay(world, body, now);
        const waitedOn =
          asked || [...world.bodies.values()].some((other) => other.makeWay?.for === body.id);
        to = waitedOn ? null : yieldHop(world, body, priority);
        body.route = null;
        body.blockedSince = now;
      }
      if (!to) {
        body.retryAt = now + RETRY_MS;
        continue;
      }
    }
    const length = distance(layout, body, to);
    if (length < ARRIVED * 0.5) {
      body.blockedSince ??= now;
      body.retryAt = now + RETRY_MS;
      continue;
    }
    if (distance(layout, to, goal) < dist - 1e-6) body.blockedSince = null;
    if (Math.abs(to.x - body.x) > 0.002) body.dir = to.x > body.x ? 1 : -1;
    body.walk.hops++;
    body.hop = {
      from: { x: body.x, d: body.d },
      to,
      start: now,
      dur: HOP_MS * (0.7 + (0.3 * Math.min(length, HOP)) / HOP),
    };
  }
}

export function nextWake(world: World, now: number): number {
  if (world.still) return Infinity;
  let wake = lightsWake(world, now);
  for (const body of world.bodies.values()) {
    if (body.hop || now - body.landed < LAND_MS + REST_MS) return now;
    const goal = world.goals.get(body.id);
    if (goal && distance(world.layout, body, goal) >= ARRIVED) {
      wake = Math.min(wake, Math.max(body.landed + REST_MS, body.retryAt, body.departAt));
    } else if (BEHAVIOUR[body.state].wanders) {
      const p = body.pastime;
      wake = Math.min(wake, !p || (p.until === Infinity && p.host !== body.id) ? now : p.until);
    }
  }
  return Math.max(wake, now);
}
