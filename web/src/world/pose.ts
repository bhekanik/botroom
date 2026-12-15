import { ATTENTION_MS, BEHAVIOUR } from './behaviour';
import {
  clamp,
  distance,
  guestsOf,
  LAND_MS,
  lerp,
  ARRIVED,
  type Body,
  type BotPose,
  type Look,
  type Point,
  type World,
} from './world-state';

export function poses(world: World, now: number): BotPose[] {
  const out: BotPose[] = [];
  for (const body of world.bodies.values()) out.push(poseOf(world, body, now));
  return out;
}

export function positionAt(world: World, id: string, now: number): Point | null {
  const body = world.bodies.get(id);
  if (!body) return null;
  if (!body.hop || world.still) return { x: body.x, d: body.d };
  const t = clamp((now - body.hop.start) / body.hop.dur, 0, 1);
  const eased = t * t * (3 - 2 * t);
  return {
    x: lerp(body.hop.from.x, body.hop.to.x, eased),
    d: lerp(body.hop.from.d, body.hop.to.d, eased),
  };
}

export function poseOf(world: World, body: Body, now: number): BotPose {
  const behaviour = BEHAVIOUR[body.state];
  const goal = world.goals.get(body.id) ?? body;
  const at = positionAt(world, body.id, now)!;
  let lift = 0;
  let sx = 1;
  let sy = 1;
  let dir = body.dir;
  const moving = !!body.hop && !world.still;

  if (moving) {
    const t = clamp((now - body.hop!.start) / body.hop!.dur, 0, 1);
    lift = Math.sin(Math.PI * t) * 0.55;
    const stretch = t < 0.15 ? -0.1 * (1 - t / 0.15) : 0.08 * Math.sin(Math.PI * t);
    sy = 1 + stretch;
    sx = 1 - stretch * 0.7;
  } else if (!world.still && now - body.landed < LAND_MS) {
    const k = (now - body.landed) / LAND_MS;
    const squash = 0.12 * Math.sin(Math.PI * k);
    sy = 1 - squash;
    sx = 1 + squash * 0.7;
  }

  const settled = !moving && distance(world.layout, body, goal) < ARRIVED * 2;
  let look: Look = moving ? 'travel' : 'side';
  let partner: string | null = null;
  const seat =
    settled && body.seat ? world.arrangement.seats[body.seat.zone][body.seat.index] : undefined;
  const seatless = !!body.seat && !world.arrangement.seats[body.seat.zone][body.seat.index];

  const p = behaviour.wanders ? body.pastime : null;
  const doing = settled && p && p.until !== Infinity ? p : null;
  const spot = doing?.spot ? world.arrangement.spots.find((s) => s.id === doing.spot) : undefined;

  if (!moving) {
    const mateId = body.with ?? (p?.kind === 'chat' ? chatMate(world, body, p.host) : null);
    const mate = mateId ? world.bodies.get(mateId) : undefined;
    if (mate && settled) {
      partner = mate.id;
      dir = mate.x >= body.x ? 1 : -1;
      look = 'side';
    } else if (behaviour.facesViewer && settled) {
      look = 'viewer';
    } else if (behaviour.laptop && settled && !seatless) {
      look = 'work';
    } else if (settled && body.seat && !seatless) {
      dir = world.layout.facing?.[body.seat.zone] ?? dir;
    } else if (doing) {
      if (spot) dir = spot.dir;
      const lamp = world.arrangement.lamp;
      if (doing.kind === 'lamp' && lamp) dir = lamp.x >= body.x ? 1 : -1;
      look =
        doing.kind === 'window' || doing.kind === 'lamp'
          ? 'up'
          : doing.kind === 'read' || doing.kind === 'tea' || doing.kind === 'nap'
            ? 'down'
            : 'side';
    } else if (!settled && !world.still && now < body.departAt) {
      if (Math.abs(goal.x - body.x) > 0.002) dir = goal.x > body.x ? 1 : -1;
      look = 'travel';
    }
  }
  if (doing?.kind === 'nap') {
    sy *= 0.93;
    sx *= 1.05;
  }

  if (!world.still && behaviour.attention && !moving) {
    const elapsed = now - body.since;
    if (elapsed < ATTENTION_MS) {
      const phase = (elapsed % 1000) / 1000;
      if (phase < 0.42) {
        const t = phase / 0.42;
        lift = Math.sin(Math.PI * t) * 0.32;
        sy = 1 + 0.06 * Math.sin(Math.PI * t);
        sx = 1 - 0.04 * Math.sin(Math.PI * t);
      }
    } else {
      lift =
        (0.05 * (1 + Math.sin(((elapsed - ATTENTION_MS) / 2400) * Math.PI * 2 - Math.PI / 2))) / 2;
    }
  }
  if (behaviour.slumps && !moving) {
    sy *= 0.93;
    sx *= 1.04;
  }

  return {
    id: body.id,
    state: body.state,
    behaviour,
    x: at.x,
    d: at.d,
    lift,
    sx,
    sy,
    dir,
    look,
    moving,
    settled,
    partner,
    seat: seat && body.seat ? { zone: body.seat.zone, seat } : null,
    pastime: doing?.kind ?? null,
    raise: seat?.raise ?? spot?.raise ?? 0,
  };
}

export function chatMate(world: World, body: Body, host: string | null): string | null {
  if (!host) return null;
  if (host !== body.id) return world.bodies.has(host) ? host : null;
  return guestsOf(world, host).find((g) => g.pastime.until !== Infinity)?.id ?? null;
}
