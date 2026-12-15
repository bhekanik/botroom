import { BEHAVIOUR } from './behaviour';
import {
  ARRIVED,
  chattingWith,
  distance,
  freeSpot,
  GIVE_UP_MS,
  guestsOf,
  PAUSE_MS,
  type Activity,
  type Body,
  type Point,
  type World,
} from './world-state';

export const PASTIMES = ['read', 'tv', 'chat', 'nap', 'tea', 'window'] as const;
export type Pastime = (typeof PASTIMES)[number];

const DWELL_MIN_MS = 30_000;
export const DWELL_MAX_MS = 180_000;
const CHAT_MIN_MS = 20_000;

const WEIGHT = { read: 1.4, tv: 2.4, chat: 2.6, nap: 1.2, tea: 1.4, window: 1.2 } satisfies Record<
  Pastime,
  number
>;

export function dwell(rand: () => number): number {
  return Math.round(DWELL_MIN_MS + rand() ** 1.6 * (DWELL_MAX_MS - DWELL_MIN_MS));
}

export function choosePastime(
  rand: () => number,
  possible: ReadonlySet<Pastime>,
  last: Pastime | null,
): Pastime {
  const options = PASTIMES.filter((p) => p === 'read' || possible.has(p));
  const weights = options.map((p) => WEIGHT[p] * (p === last ? 0.3 : 1));
  let pick = rand() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < options.length; i++) {
    pick -= weights[i]!;
    if (pick < 0) return options[i]!;
  }
  return options[options.length - 1]!;
}

export function endPastime(world: World, body: Body, now: number) {
  const p = body.pastime;
  body.pastime = null;
  if (p?.kind !== 'chat' || !p.host) return;
  const members = [...world.bodies.values()]
    .filter(chattingWith(p.host))
    .filter((other) => other.id !== body.id);
  if (p.host === body.id || members.length < 2) {
    for (const other of members) other.pastime.until = Math.min(other.pastime.until, now);
  }
}

export function startPastime(world: World, body: Body, now: number) {
  endPastime(world, body, now);
  const { layout } = world;
  const taken = new Set<string>();
  for (const other of world.bodies.values())
    if (other.id !== body.id && other.pastime?.spot) taken.add(other.pastime.spot);
  const open = world.arrangement.spots.filter((spot) => !taken.has(spot.id));
  const possible = new Set<Pastime>(open.map((spot) => spot.pastime));
  const partner = world.still ? null : chatPartner(world, body, now);
  if (partner) possible.add('chat');
  const kind = choosePastime(body.rand, possible, body.lastPastime);
  body.lastPastime = kind;
  const activity = (
    at: Point,
    spot: string | null,
    host: string | null,
    dur: number,
  ): Activity => ({
    kind,
    spot,
    at,
    host,
    dur,
    since: now,
    until: Infinity,
    giveUpAt: now + GIVE_UP_MS,
  });

  if (kind === 'chat' && partner) {
    const hosting = partner.pastime?.kind === 'chat' ? partner.pastime : null;
    if (hosting) {
      body.pastime = activity({ x: body.x, d: body.d }, null, partner.id, CHAT_MIN_MS);
    } else {
      const dur = Math.max(dwell(body.rand), DWELL_MIN_MS);
      partner.pastime = {
        kind: 'chat',
        spot: null,
        at: { x: partner.x, d: partner.d },
        host: partner.id,
        dur,
        since: now,
        until: Infinity,
        giveUpAt: Infinity,
      };
      partner.lastPastime = 'chat';
      body.pastime = activity({ x: body.x, d: body.d }, null, partner.id, dur);
    }
  } else {
    const choices = open.filter((spot) => spot.pastime === kind);
    const floor = kind === 'read' && (!choices.length || body.rand() < 0.5);
    const spot = floor ? null : (choices[Math.floor(body.rand() * choices.length)] ?? null);
    const at = spot ? { x: spot.x, d: spot.d } : freeSpot(world, layout.floor, body.rand, body.id);
    body.pastime = activity(at, spot?.id ?? null, null, dwell(body.rand));
  }
  if (!world.still) body.departAt = now + PAUSE_MS * (1 + body.rand());
}

export function arrive(world: World, p: Activity, now: number) {
  p.since = now;
  p.until = now + p.dur;
  if (p.kind === 'lamp') world.lights.on = world.lights.want;
  if (p.kind !== 'chat' || !p.host) return;
  const host = world.bodies.get(p.host)?.pastime;
  if (!host) return;
  if (host.until === Infinity) {
    host.since = now;
    host.until = p.until;
  } else {
    const until = Math.max(host.until, now + CHAT_MIN_MS);
    host.until = until;
    for (const guest of guestsOf(world, p.host))
      if (guest.pastime.until !== Infinity) guest.pastime.until = until;
  }
}

export function chatPartner(world: World, body: Body, now: number): Body | null {
  const free = [...world.bodies.values()].filter(
    (other) => other.id !== body.id && BEHAVIOUR[other.state].wanders && !other.hop,
  );
  const rooms = free.filter((other) => {
    const p = other.pastime;
    return (
      p?.kind === 'chat' &&
      p.host === other.id &&
      p.until !== Infinity &&
      p.until - now > CHAT_MIN_MS &&
      guestsOf(world, other.id).length === 1
    );
  });
  const hosts = rooms.length
    ? rooms
    : free.filter((other) => {
        const p = other.pastime;
        const goal = world.goals.get(other.id);
        const settled = !!goal && distance(world.layout, other, goal) < ARRIVED;
        if (world.opening) return p?.kind === 'read' && !p.spot;
        return (
          settled &&
          (!p ||
            (p.kind === 'read' && !p.spot && p.until !== Infinity && now - p.since >= DWELL_MIN_MS))
        );
      });
  if (!hosts.length) return null;
  return hosts[Math.floor(body.rand() * hosts.length)]!;
}
