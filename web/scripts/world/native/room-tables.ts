import { ACTIVITY_STATES, type ActivityState } from '@/faces';
import { mulberry32 } from '@/lib';

import { BEHAVIOUR, bubbleKind, bubbleText, type BubbleKind } from '../../../src/world/behaviour';
import { layoutBubbles, type BubbleRequest, type Obstacle } from '../../../src/world/bubble-layout';
import { localDay, skyAt } from '../../../src/world/daylight';
import { visibleBots } from '../../../src/world/home-bots';
import { isCompact, type SceneSize } from '../../../src/world/scene';
import { roomForDay } from '../../../src/world/scenes/rooms';
import { roomSceneFor, windowBox, type WindowKind } from '../../../src/world/scenes/room';
import {
  botSize,
  deskTop,
  drawnAt,
  lampAt,
  layout,
  pastimeProps,
  project,
} from '../../../src/world/scenes/room-layout';
import { createWorld, poses, step } from '../../../src/world/sim';
import { uuids } from './room-runs';

const SIZES: SceneSize[] = [
  { w: 402, h: 350 },
  { w: 402, h: 300 },
  { w: 375, h: 320 },
  { w: 440, h: 380 },
  { w: 640, h: 400 },
  { w: 960, h: 600 },
  { w: 1440, h: 900 },
];

const COUNTS = [
  { work: 0, lounge: 0, nook: 0, edge: 0 },
  { work: 1, lounge: 1, nook: 1, edge: 1 },
  { work: 3, lounge: 2, nook: 1, edge: 2 },
  { work: 6, lounge: 4, nook: 3, edge: 3 },
  { work: 10, lounge: 10, nook: 10, edge: 10 },
];

const WINDOWS: WindowKind[] = ['arch', 'tall', 'wide', 'grid'];

export function layoutFixtures() {
  return SIZES.map((size) => {
    const l = layout(size);
    const arrangements = COUNTS.map((counts) => ({ counts, ...l.arrange(counts) }));
    const scene = roomSceneFor({ id: 'lounge', name: 'Lounge', window: 'arch', counter: 'kettle' });
    return {
      size,
      compact: isCompact(size),
      bounds: l.bounds,
      floor: l.floor,
      aspect: l.aspect,
      gap: l.gap,
      facing: l.facing,
      botSize: botSize(size),
      arrangements: arrangements.map((a) => ({
        counts: a.counts,
        seats: a.seats,
        rows: a.rows,
        blocked: a.blocked,
        spots: a.spots,
        lamp: a.lamp ?? null,
        deskTops: a.rows.work.map((row) => deskTop(row.d, size)),
        lampX: a.rows.nook[0] ? lampAt(a.rows.nook[0], size) : null,
        laptops: a.seats.work.map((seat) => {
          const at = project(seat.x, seat.d, size);
          return scene.laptop(at, botSize(size) * at.scale, size, seat);
        }),
      })),
      props: pastimeProps(size),
      projections: [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1].flatMap((x) =>
        [0, 0.07, 0.3, 0.5, 0.7, 0.97, 1].map((d) => ({
          x,
          d,
          ...project(x, d, size),
          drawn: drawnAt(d, size),
        })),
      ),
      windows: WINDOWS.map((kind) => ({ kind, ...windowBox(kind, size) })),
    };
  });
}

const ZONES = [
  'Africa/Johannesburg',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'Australia/Sydney',
  'Asia/Tokyo',
  'Asia/Kolkata',
  'Asia/Kathmandu',
  'America/Sao_Paulo',
  'Pacific/Auckland',
  'America/Santiago',
  'UTC',
];

const DAYS = [
  Date.UTC(2026, 0, 15),
  Date.UTC(2026, 2, 29),
  Date.UTC(2026, 3, 10),
  Date.UTC(2026, 6, 1),
  Date.UTC(2026, 9, 20),
  Date.UTC(2026, 10, 1),
];

export function skyFixtures() {
  const cases = [];
  for (const zone of ZONES)
    for (const day of DAYS)
      for (let hour = 0; hour < 24; hour++) {
        const instant = day + hour * 3_600_000 + 17 * 60_000 + 23_456;
        const local = localDay(instant, zone);
        cases.push({
          zone,
          instant,
          sky: skyAt(instant, zone),
          day: local,
          room: roomForDay(local).variant,
        });
      }
  return { cases };
}

const LABELS = ['', 'Reading the six listings', 'Needs your approval', 'Writing a reply…', 'Free'];

export function visibleFixtures() {
  const rand = mulberry32(5);
  const cases = [];
  for (let n = 0; n <= 16; n++) {
    for (let k = 0; k < 3; k++) {
      const bots = Array.from({ length: n }, (_, i) => ({
        id: `b${i}`,
        activity: { state: ACTIVITY_STATES[Math.floor(rand() * ACTIVITY_STATES.length)]! },
      }));
      for (const max of [10, Infinity]) {
        const { shown, hidden } = visibleBots(bots, max);
        cases.push({
          max: Number.isFinite(max) ? max : null,
          states: bots.map((b) => b.activity.state),
          shown: shown.map((b) => b.id),
          hidden,
        });
      }
    }
  }
  return { cases };
}

export function behaviourFixtures() {
  return {
    behaviour: ACTIVITY_STATES.map((state) => ({ state, ...BEHAVIOUR[state] })),
    text: ACTIVITY_STATES.flatMap((state) =>
      LABELS.map((label) => ({ state, label, text: bubbleText(state, label) })),
    ),
    kinds: ACTIVITY_STATES.flatMap((state) =>
      [null, 'x'].flatMap((w) =>
        [true, false].map((settled) => ({
          state,
          with: w,
          settled,
          kind: bubbleKind(state, w, settled),
        })),
      ),
    ),
  };
}

const ORDER_IDS = [
  ...uuids(3, 12),
  'pa',
  'news',
  'chef',
  'PA',
  'Pa',
  'a',
  'B',
  'b',
  'bot-2',
  'bot_1',
  'bot 3',
  'bot10',
  'bot9',
  'z-9',
  'A1',
  '0abc',
  '00000000-0000-4000-8000-000000000000',
];

const ORDER_COLLATOR = new Intl.Collator('en');

export function orderFixtures() {
  const sorted = [...ORDER_IDS].sort(ORDER_COLLATOR.compare);
  const pairs = ORDER_IDS.flatMap((a) =>
    ORDER_IDS.map((b) => [a, b, Math.sign(ORDER_COLLATOR.compare(a, b))] as const),
  );
  return { ids: ORDER_IDS, sorted, pairs };
}

const PRIORITY = {
  speech: 0,
  muted: 1,
  chat: 2,
  thought: 3,
  wait: 4,
  sleep: 5,
} satisfies Record<BubbleKind, number>;

function crowdedRequests(size: SceneSize, seed: number, count: number) {
  const ids = uuids(seed, count);
  const rand = mulberry32(seed);
  const states: ActivityState[] = ids.map(
    () => ACTIVITY_STATES[Math.floor(rand() * ACTIVITY_STATES.length)]!,
  );
  const world = createWorld(
    layout(size),
    ids.map((id, i) => ({ id, state: states[i]! })),
    1000,
  );
  step(world, 1000 + 40_000);
  const base = botSize(size);
  const requests: BubbleRequest<string>[] = [];
  const heads: Obstacle[] = [];
  for (const p of poses(world, 1000 + 40_000)) {
    const proj = project(p.x, p.d, size);
    const drawn = base * proj.scale;
    const feet = proj.py - p.raise * drawn;
    const headTop = feet - drawn * 0.86 - p.lift * drawn * 0.55;
    heads.push({
      id: p.id,
      left: proj.px - drawn * 0.38,
      right: proj.px + drawn * 0.38,
      top: headTop,
      bottom: feet - drawn * 0.12 - p.lift * drawn * 0.55,
    });
    const kind = bubbleKind(p.state, null, p.settled);
    if (!kind) continue;
    const label = LABELS[Math.floor(rand() * LABELS.length)]!;
    requests.push({
      id: p.id,
      el: p.id,
      tail: null,
      kind,
      priority: PRIORITY[kind],
      anchorX: proj.px + (kind === 'wait' || kind === 'sleep' ? drawn * 0.34 : 0),
      headY: headTop,
      drawn,
      width: kind === 'sleep' ? 34 : kind === 'wait' ? 26 : 22 + label.length * 7,
      height: kind === 'sleep' ? 34 : 30,
    });
  }
  return { requests, heads };
}

export function bubbleFixtures() {
  const cases = [];
  for (const [size, seed, count] of [
    [{ w: 402, h: 350 }, 41, 10],
    [{ w: 402, h: 300 }, 43, 10],
    [{ w: 402, h: 300 }, 47, 14],
    [{ w: 960, h: 600 }, 53, 12],
    [{ w: 1440, h: 900 }, 59, 20],
    [{ w: 200, h: 120 }, 61, 8],
  ] as const) {
    const { requests, heads } = crowdedRequests(size, seed, count);
    const placed = layoutBubbles(requests, size, heads);
    cases.push({
      size,
      requests: requests.map(({ el: _el, tail: _tail, ...r }) => r),
      heads,
      placed: placed.map((p) => ({
        id: p.id,
        mode: p.mode,
        left: p.left,
        top: p.top,
        tailX: p.tailX,
        tailVisible: p.tailVisible,
      })),
    });
  }
  return { cases };
}
