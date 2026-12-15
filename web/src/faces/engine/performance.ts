import type { ActivityState } from '../activity';
import { ACTIVITY_POSE } from '../activity-pose';
import { fnv1a } from '../face-spec';
import { mulberry32 } from '@/lib';
import type { Expression } from './eyes';

export type BeatKind = 'look' | 'tilt' | 'lean' | 'rock' | 'eyes';

export type PerformancePose = { aim: [number, number]; roll: number; scale: number };

export type Beat = {
  kind: BeatKind;
  start: number;
  move: number;
  hold: number;
  to: PerformancePose;
  expression: Expression;
};

export const PERFORMING: ReadonlySet<ActivityState> = new Set(['thinking', 'writing', 'working']);

export const OTHER_EXPRESSIONS: Partial<Record<ActivityState, Expression[]>> = {
  thinking: ['glance', 'rest', 'squint'],
  writing: ['focus'],
  working: ['down', 'glance', 'wide'],
};

export const BEAT_MOVE_MS = 180;
export const ROCK_ROLL_MS = 380;
const ROCK_ROLLS = [-10, 10, -10];
export const TURN_MS = 700;
export const ARRIVAL_TURN_MS = 300;
const TURN_EVERY: [number, number] = [6000, 9000];
const TURN_GAP_MS = 3000;
const TURN_EXPRESSION_MS = 1000;
export const FIRST_BEAT_MS = ARRIVAL_TURN_MS + TURN_MS;
const NEUTRAL: PerformancePose = { aim: [0, 0], roll: 0, scale: 1 };
const KINDS: [BeatKind, number][] = [
  ['look', 3],
  ['tilt', 2],
  ['lean', 1],
  ['rock', 1],
  ['eyes', 2],
];

const between = (rand: () => number, lo: number, hi: number) => lo + rand() * (hi - lo);

export function beats(seed: string, state: ActivityState, until: number): Beat[] {
  const rand = mulberry32(fnv1a(seed));
  const own = ACTIVITY_POSE[state].expression;
  const others = OTHER_EXPRESSIONS[state] ?? [];
  const out: Beat[] = [];
  let at = FIRST_BEAT_MS;
  let pose = NEUTRAL;
  let last: BeatKind | null = null;
  while (at <= until) {
    const kind = pickKind(rand, last, others.length > 0);
    let to: PerformancePose;
    let hold = between(rand, 500, 1200);
    let move = BEAT_MOVE_MS;
    let expression = own;
    if (kind === 'look')
      to = { aim: [between(rand, -1, 1), between(rand, -1, 1)], roll: 0, scale: 1 };
    else if (kind === 'tilt')
      to = { aim: pose.aim, roll: (rand() < 0.5 ? -1 : 1) * between(rand, 6, 12), scale: 1 };
    else if (kind === 'lean') {
      to = { aim: [0.9, 0.5], roll: 20, scale: 0.85 };
      hold = between(rand, 800, 1200);
    } else if (kind === 'rock') {
      to = { aim: pose.aim, roll: ROCK_ROLLS[ROCK_ROLLS.length - 1]!, scale: 1 };
      move = ROCK_ROLL_MS;
      hold = 0;
    } else {
      to = { aim: pose.aim, roll: 0, scale: 1 };
      expression = others[Math.floor(rand() * others.length)]!;
    }
    out.push({ kind, start: at, move, hold, to, expression });
    at += (kind === 'rock' ? ROCK_ROLLS.length * move : move) + hold;
    pose = to;
    last = kind;
  }
  return out;
}

function pickKind(rand: () => number, last: BeatKind | null, eyes: boolean): BeatKind {
  const allowed = KINDS.filter(
    ([kind]) => (kind !== last || kind === 'look') && (kind !== 'eyes' || eyes),
  );
  let r = rand() * allowed.reduce((sum, [, w]) => sum + w, 0);
  for (const [kind, w] of allowed) if ((r -= w) < 0) return kind;
  return allowed[allowed.length - 1]![0];
}

export function turns(seed: string, until: number, wordChanges: readonly number[] = []): number[] {
  const rand = mulberry32((fnv1a(seed) ^ 0x9e3779b9) >>> 0);
  const changes = [...wordChanges].sort((a, b) => a - b);
  const out: number[] = [];
  let next = ARRIVAL_TURN_MS;
  let periodic = Infinity;
  for (;;) {
    while (changes.length && changes[0]! < next) {
      const change = changes.shift()!;
      if (out.length && change - out[out.length - 1]! >= TURN_GAP_MS) {
        next = change;
        break;
      }
    }
    if (next > until) return out;
    out.push(next);
    periodic = next + between(rand, TURN_EVERY[0], TURN_EVERY[1]);
    next = periodic;
  }
}

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixPose = (a: PerformancePose, b: PerformancePose, t: number): PerformancePose => ({
  aim: [mix(a.aim[0], b.aim[0], t), mix(a.aim[1], b.aim[1], t)],
  roll: mix(a.roll, b.roll, t),
  scale: mix(a.scale, b.scale, t),
});

export type PerformanceFrame = PerformancePose & {
  expression: Expression;
  spinStart: number | null;
  moving: boolean;
};

export function performanceAt(
  state: ActivityState,
  t: number,
  beatList: readonly Beat[],
  turnList: readonly number[],
): PerformanceFrame {
  const own = ACTIVITY_POSE[state].expression;
  let from = NEUTRAL;
  let pose = NEUTRAL;
  let expression = own;
  let moving = false;
  for (let i = 0; i < beatList.length && beatList[i]!.start <= t; i++) {
    const beat = beatList[i]!;
    expression = beat.expression;
    const elapsed = t - beat.start;
    if (beat.kind === 'rock') {
      const roll = Math.min(Math.floor(elapsed / beat.move), ROCK_ROLLS.length - 1);
      const start = roll === 0 ? from.roll : ROCK_ROLLS[roll - 1]!;
      const p = Math.min((elapsed - roll * beat.move) / beat.move, 1);
      pose = { ...beat.to, roll: mix(start, ROCK_ROLLS[roll]!, easeInOut(p)) };
      moving = elapsed < ROCK_ROLLS.length * beat.move;
    } else {
      const p = Math.min(elapsed / beat.move, 1);
      pose = mixPose(from, beat.to, easeInOut(p));
      moving = p < 1;
    }
    from = beat.to;
  }
  let spinStart: number | null = null;
  for (const start of turnList) {
    if (start > t) break;
    if (t < start + TURN_MS) {
      spinStart = start;
      moving = true;
    }
    if (t >= start + TURN_MS / 2 && t < start + TURN_MS + TURN_EXPRESSION_MS)
      expression = turnExpression(state, start);
  }
  return { ...pose, expression, spinStart, moving };
}

export function turnExpression(state: ActivityState, turnStart: number): Expression {
  const others = OTHER_EXPRESSIONS[state] ?? [];
  return others.length
    ? others[Math.floor(turnStart / 7) % others.length]!
    : ACTIVITY_POSE[state].expression;
}
