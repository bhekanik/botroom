import type { ActivityState } from '@/faces';
import { mulberry32 } from '@/lib';

import type { SceneSize } from '../../../src/world/scene';
import { layout, project, botSize } from '../../../src/world/scenes/room-layout';
import {
  createWorld,
  nextWake,
  poses,
  setLights,
  step,
  syncBots,
  type World,
  type WorldBotInput,
} from '../../../src/world/sim';
import { pose, snapshot } from './room-snapshot';
import { trackRandom } from './tracked-random';

type Op =
  | { op: 'state'; id: string; state: ActivityState; with?: string | null }
  | { op: 'remove'; id: string }
  | { op: 'add'; id: string; state: ActivityState }
  | { op: 'lights'; want: boolean }
  | { op: 'still'; value: boolean }
  | { op: 'resize'; size: SceneSize };

type Scenario = {
  name: string;
  seed: number;
  size: SceneSize;
  start: ActivityState[];
  lights: boolean;
  seconds: number;
  events: { at: number; ops: Op[] }[];
};

const FRAME = 1000 / 60;
const round = (v: number) => Math.round(v * 1000) / 1000;
const T0 = 1000;
const BLOCKS = 10;
const EVENT_BLOCKS = 5;
const BLOCK_STEPS = 10;

export function uuids(seed: number, count: number): string[] {
  const rand = mulberry32(seed);
  const hex = () => Math.floor(rand() * 16).toString(16);
  return Array.from({ length: count }, () => {
    const h = Array.from({ length: 32 }, hex);
    h[12] = '4';
    h[16] = '89ab'[Math.floor(rand() * 4)]!;
    const s = h.join('');
    return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
  });
}

const SCENARIOS: Scenario[] = [
  {
    name: 'phone',
    seed: 11,
    size: { w: 402, h: 350 },
    start: [
      'idle',
      'idle',
      'idle',
      'idle',
      'working',
      'idle',
      'dreaming',
      'waiting',
      'offline',
      'idle',
    ],
    lights: false,
    seconds: 240,
    events: [
      { at: 8, ops: [{ op: 'state', id: '#2', state: 'needs-you' }] },
      { at: 15, ops: [{ op: 'state', id: '#3', state: 'thinking' }] },
      {
        at: 22,
        ops: [
          { op: 'state', id: '#0', state: 'working' },
          { op: 'state', id: '#9', state: 'working', with: '#0' },
        ],
      },
      { at: 40, ops: [{ op: 'lights', want: true }] },
      {
        at: 55,
        ops: [
          { op: 'state', id: '#2', state: 'working' },
          { op: 'state', id: '#5', state: 'done' },
        ],
      },
      { at: 70, ops: [{ op: 'still', value: true }] },
      { at: 80, ops: [{ op: 'still', value: false }] },
      { at: 95, ops: [{ op: 'remove', id: '#6' }] },
      { at: 110, ops: [{ op: 'add', id: '#6', state: 'writing' }] },
      { at: 130, ops: [{ op: 'state', id: '#3', state: 'failed' }] },
      { at: 150, ops: [{ op: 'lights', want: false }] },
      {
        at: 200,
        ops: [
          { op: 'state', id: '#0', state: 'idle' },
          { op: 'state', id: '#9', state: 'idle' },
          { op: 'state', id: '#2', state: 'idle' },
          { op: 'state', id: '#4', state: 'idle' },
        ],
      },
    ],
  },
  {
    name: 'desktop',
    seed: 23,
    size: { w: 960, h: 600 },
    start: [
      'working',
      'writing',
      'idle',
      'needs-you',
      'idle',
      'waiting',
      'idle',
      'working',
      'idle',
      'dreaming',
    ],
    lights: true,
    seconds: 240,
    events: [
      { at: 5, ops: [{ op: 'state', id: '#2', state: 'working', with: '#0' }] },
      { at: 30, ops: [{ op: 'lights', want: false }] },
      {
        at: 45,
        ops: [
          { op: 'state', id: '#3', state: 'working' },
          { op: 'state', id: '#4', state: 'needs-you' },
        ],
      },
      { at: 60, ops: [{ op: 'resize', size: { w: 1440, h: 900 } }] },
      {
        at: 90,
        ops: [
          { op: 'state', id: '#0', state: 'done' },
          { op: 'state', id: '#2', state: 'idle' },
          { op: 'state', id: '#7', state: 'waiting' },
        ],
      },
      { at: 120, ops: [{ op: 'state', id: '#8', state: 'offline' }] },
      { at: 150, ops: [{ op: 'lights', want: true }] },
      {
        at: 180,
        ops: [
          { op: 'state', id: '#4', state: 'idle' },
          { op: 'state', id: '#5', state: 'idle' },
          { op: 'state', id: '#9', state: 'idle' },
        ],
      },
    ],
  },
  {
    name: 'compact',
    seed: 37,
    size: { w: 402, h: 300 },
    start: [
      'idle',
      'idle',
      'idle',
      'idle',
      'idle',
      'idle',
      'idle',
      'thinking',
      'needs-you',
      'idle',
    ],
    lights: true,
    seconds: 240,
    events: [
      { at: 12, ops: [{ op: 'state', id: '#8', state: 'working' }] },
      { at: 25, ops: [{ op: 'lights', want: false }] },
      {
        at: 50,
        ops: [
          { op: 'state', id: '#1', state: 'waiting' },
          { op: 'state', id: '#2', state: 'waiting' },
          { op: 'state', id: '#3', state: 'dreaming' },
        ],
      },
      { at: 75, ops: [{ op: 'remove', id: '#9' }] },
      { at: 100, ops: [{ op: 'resize', size: { w: 402, h: 350 } }] },
      { at: 125, ops: [{ op: 'state', id: '#7', state: 'needs-you' }] },
      { at: 160, ops: [{ op: 'add', id: '#9', state: 'idle' }] },
      {
        at: 190,
        ops: [
          { op: 'state', id: '#1', state: 'idle' },
          { op: 'state', id: '#2', state: 'idle' },
          { op: 'state', id: '#3', state: 'idle' },
          { op: 'state', id: '#8', state: 'idle' },
        ],
      },
    ],
  },
];

type Bot = { id: string; state: ActivityState; with: string | null };

function inputs(bots: Bot[]): WorldBotInput[] {
  const ids = new Set(bots.map((b) => b.id));
  return bots.map((b) => ({
    id: b.id,
    state: b.state,
    with: b.with && ids.has(b.with) && b.with !== b.id ? b.with : null,
  }));
}

type Resolved = Exclude<Op, { op: 'state' } | { op: 'add' } | { op: 'remove' }> | ResolvedBotOp;
type ResolvedBotOp =
  | { op: 'state'; id: string; state: ActivityState; with: string | null }
  | { op: 'remove'; id: string }
  | { op: 'add'; id: string; state: ActivityState };

function resolve(ids: string[], op: Op): Resolved {
  const id = (ref: string) => ids[Number(ref.slice(1))]!;
  if (op.op === 'state') return { ...op, id: id(op.id), with: op.with ? id(op.with) : null };
  if (op.op === 'add' || op.op === 'remove') return { ...op, id: id(op.id) };
  return op;
}

function samplePoints(world: World, size: SceneSize, now: number) {
  const base = botSize(size);
  return poses(world, now).map((p) => {
    const proj = project(p.x, p.d, size);
    const drawn = base * proj.scale;
    const feet = proj.py - p.raise * drawn;
    return [p.id, round(proj.px), round(feet - p.lift * drawn * 0.55)];
  });
}

export function roomRuns() {
  return SCENARIOS.map((scenario) => {
    const ids = uuids(scenario.seed, scenario.start.length);
    let bots: Bot[] = scenario.start.map((state, i) => ({ id: ids[i]!, state, with: null }));
    let size = scenario.size;
    let still = false;
    const world = createWorld(layout(size), inputs(bots), T0, { lights: scenario.lights });
    trackRandom(world);
    const start = snapshot(world, size);
    const events = scenario.events.map((e) => ({
      at: T0 + e.at * 1000,
      ops: e.ops.map((op) => resolve(ids, op)),
    }));
    const end = T0 + scenario.seconds * 1000;
    const pick = mulberry32(scenario.seed * 7 + 1);
    const times: number[] = [];
    const samples: { i: number; now: number; points: ReturnType<typeof samplePoints> }[] = [];
    const blocks: { before: unknown; steps: unknown[] }[] = [];
    let block: { before: unknown; steps: unknown[] } | null = null;
    let eventBlocks = 0;
    let t = T0 + FRAME;
    let nextEvent = 0;
    let nextSample = T0;
    let i = 0;
    const spacing = Math.floor((scenario.seconds * 1000) / (BLOCKS - EVENT_BLOCKS + 1));
    let nextMark = T0 + spacing;
    while (t <= end) {
      const ops: Resolved[] = [];
      while (nextEvent < events.length && events[nextEvent]!.at <= t) {
        ops.push(...events[nextEvent]!.ops);
        nextEvent++;
      }
      if (!block && blocks.length < BLOCKS) {
        const forEvent = ops.length > 0 && eventBlocks < EVENT_BLOCKS;
        const forMark = t >= nextMark && blocks.length - eventBlocks < BLOCKS - EVENT_BLOCKS;
        if (forEvent || forMark) {
          if (forEvent) eventBlocks++;
          else nextMark += spacing;
          block = { before: snapshot(world, size), steps: [] };
        }
      }
      let changed = false;
      for (const op of ops) {
        if (op.op === 'state') {
          bots = bots.map((b) => (b.id === op.id ? { ...b, state: op.state, with: op.with } : b));
          changed = true;
        } else if (op.op === 'add') {
          bots = [...bots, { id: op.id, state: op.state, with: null }];
          changed = true;
        } else if (op.op === 'remove') {
          bots = bots.filter((b) => b.id !== op.id);
          changed = true;
        } else if (op.op === 'lights') {
          setLights(world, op.want, t);
        } else if (op.op === 'still') {
          still = op.value;
          changed = true;
        } else if (op.op === 'resize') {
          size = op.size;
          changed = true;
        }
      }
      if (changed) {
        world.layout = layout(size);
        world.still = still;
        syncBots(world, inputs(bots), t);
      }
      step(world, t);
      trackRandom(world);
      times.push(t);
      if (block) {
        block.steps.push({
          i,
          now: t,
          lights: ops.flatMap((op) => (op.op === 'lights' ? [op.want] : [])),
          sync: changed ? { size, still, bots: inputs(bots) } : null,
          after: snapshot(world, size),
          poses: block.steps.length % 2 ? null : poses(world, t + 9).map(pose),
          wake: nextWake(world, t),
        });
        if (block.steps.length === BLOCK_STEPS) {
          blocks.push(block);
          block = null;
        }
      }
      if (t >= nextSample) {
        samples.push({ i, now: t, points: samplePoints(world, size, t) });
        nextSample += 2000;
      }
      i++;
      const wake = nextWake(world, t);
      const event = nextEvent < events.length ? events[nextEvent]!.at : Infinity;
      const frame = still ? 1000 : FRAME * (pick() < 0.15 ? 2 : 1);
      t = wake <= t ? t + frame : Math.max(t + FRAME, Math.min(wake, event, t + 1000));
    }
    return {
      name: scenario.name,
      size: scenario.size,
      lights: scenario.lights,
      bots: scenario.start.map((state, k) => ({ id: ids[k]!, state })),
      createdAt: T0,
      start,
      run: {
        steps: times.length,
        end,
        frame: FRAME,
        pickSeed: scenario.seed * 7 + 1,
        events,
        samples,
      },
      blocks,
    };
  });
}
