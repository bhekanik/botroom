import { BEHAVIOUR } from './behaviour';
import { endPastime } from './pastime';
import {
  distance,
  freeSpot,
  GIVE_UP_MS,
  nearestOpen,
  PAUSE_MS,
  type Body,
  type World,
} from './world-state';

export const LAMP_MS = 2500;
export const LIGHTS_ALONE_MS = 45_000;

export function setLights(world: World, want: boolean, now: number) {
  const lights = world.lights;
  if (lights.want === want) return;
  lights.want = want;
  lights.since = now;
  if (world.still) lights.on = want;
}

export function tendLights(world: World, now: number) {
  const lights = world.lights;
  if (lights.on === lights.want) return;
  const lamp = world.arrangement.lamp;
  if (world.still || !lamp || now - lights.since >= LIGHTS_ALONE_MS) {
    lights.on = lights.want;
    return;
  }
  const bodies = [...world.bodies.values()];
  if (bodies.some((body) => body.pastime?.kind === 'lamp')) return;
  const rank = (body: Body) => (body.pastime?.kind === 'chat' ? 1 : 0);
  const free = bodies
    .filter((body) => BEHAVIOUR[body.state].wanders && !body.hop)
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        distance(world.layout, a, lamp) - distance(world.layout, b, lamp) ||
        a.id.localeCompare(b.id),
    );
  const bot = free[0];
  if (!bot) return;
  endPastime(world, bot, now);
  const at =
    nearestOpen(world, { x: lamp.x - world.layout.gap * 0.7, d: lamp.d + 0.04 }, bot.id) ??
    freeSpot(world, world.layout.floor, bot.rand, bot.id);
  bot.pastime = {
    kind: 'lamp',
    spot: null,
    at,
    host: null,
    dur: LAMP_MS,
    since: now,
    until: Infinity,
    giveUpAt: now + GIVE_UP_MS,
  };
  bot.departAt = now + PAUSE_MS;
}

export function lightsWake(world: World, now: number): number {
  const lights = world.lights;
  if (lights.on === lights.want || world.still) return Infinity;
  const errand = [...world.bodies.values()].some((body) => body.pastime?.kind === 'lamp');
  if (errand) return lights.since + LIGHTS_ALONE_MS;
  const anyFree = [...world.bodies.values()].some(
    (body) => BEHAVIOUR[body.state].wanders && !body.hop,
  );
  return anyFree ? now : lights.since + LIGHTS_ALONE_MS;
}
