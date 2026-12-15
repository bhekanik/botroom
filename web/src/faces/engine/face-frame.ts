import type { EyeStyle } from '../face-spec';
import { BODY_YAWS, type BodyShape } from './bodies';
import { ringAtYaw } from './body-path';
import { EYES, FACE_BOX, FACE_CENTRE, GAZE, GAZE_TRAVEL, type Expression, type Ring } from './eyes';
import { VIEW_SPAN, faceTravelUnits } from './motion';
import { GAZE_RANGE, REST_GAZE, projectRing, type Orientation } from './sphere';

export const ENGINE_STATES = [
  'sleeping',
  'waking',
  'idle',
  'listening',
  'thinking',
  'searching',
  'working',
  'excited',
  'surprised',
  'suspicious',
  'angry',
  'drowsy',
  'happy',
  'curious',
  'confused',
  'bored',
  'proud',
  'shy',
  'sad',
  'laughing',
  'scared',
  'playful',
  'celebrate',
  'orbit',
  'radar',
  'progress',
  'spawning',
  'humming',
  'loading',
  'dictating',
  'sending',
  'receiving',
  'uploading',
  'writing',
  'notifying',
  'alerting',
  'bouncing',
  'dragging',
  'powering-down',
] as const;
export type EngineState = (typeof ENGINE_STATES)[number];

export type Look = 'side' | 'up' | 'drift' | 'saccade';

export type Pose = { e: Expression; look?: Look; at?: [number, number] };

export const POOLS: Record<EngineState, [Pose, ...Pose[]]> = {
  sleeping: [{ e: 'asleep' }],
  waking: [{ e: 'sleepy' }],
  idle: [{ e: 'rest' }, { e: 'rest', look: 'side' }, { e: 'rest', look: 'side' }],
  listening: [{ e: 'plead' }],
  thinking: [{ e: 'up' }, { e: 'up', look: 'drift' }, { e: 'up', look: 'drift' }],
  searching: [
    { e: 'rest', look: 'side' },
    { e: 'wide', look: 'side' },
  ],
  working: [{ e: 'focus' }, { e: 'focus', look: 'saccade' }, { e: 'focus', look: 'saccade' }],
  excited: [{ e: 'happy' }, { e: 'wide' }],
  surprised: [{ e: 'wide' }],
  suspicious: [{ e: 'squint', look: 'side' }],
  angry: [{ e: 'focus' }],
  drowsy: [{ e: 'sleepy' }, { e: 'asleep' }],
  happy: [{ e: 'happy' }],
  curious: [
    { e: 'wide', look: 'side' },
    { e: 'rest', look: 'up' },
  ],
  confused: [
    { e: 'up', look: 'side' },
    { e: 'rest', look: 'side' },
  ],
  bored: [{ e: 'bored', look: 'side' }],
  proud: [{ e: 'happy' }, { e: 'rest' }],
  shy: [{ e: 'down', look: 'side' }],
  sad: [{ e: 'sad' }],
  laughing: [{ e: 'happy' }],
  scared: [{ e: 'wide' }],
  playful: [{ e: 'wink' }, { e: 'happy' }],
  celebrate: [{ e: 'happy' }, { e: 'wide' }],
  orbit: [{ e: 'rest', look: 'side' }],
  radar: [{ e: 'rest', look: 'side' }],
  progress: [{ e: 'focus' }],
  spawning: [{ e: 'wide' }],
  humming: [{ e: 'happy' }],
  loading: [{ e: 'bored' }, { e: 'bored', at: [-24, 0] }],
  dictating: [{ e: 'up' }],
  sending: [{ e: 'rest' }],
  receiving: [{ e: 'rest' }],
  uploading: [{ e: 'down' }],
  writing: [
    { e: 'down', at: [-10, 0] },
    { e: 'down', at: [-3, 0] },
    { e: 'down', at: [4, 0] },
    { e: 'down', at: [11, 0] },
  ],
  notifying: [{ e: 'wide' }],
  alerting: [{ e: 'wide' }],
  bouncing: [{ e: 'happy' }],
  dragging: [{ e: 'wide', look: 'side' }],
  'powering-down': [{ e: 'closed' }],
};

const IN_ORDER: ReadonlySet<EngineState> = new Set(['writing', 'loading']);

export type Range = [number, number];

const POSE_HOLD: Partial<Record<EngineState, Range>> = {
  idle: [1400, 3600],
  thinking: [900, 1800],
  working: [260, 620],
  writing: [380, 560],
  loading: [1800, 3000],
  searching: [800, 1600],
  excited: [1100, 2000],
  drowsy: [4000, 8000],
  curious: [1800, 3200],
  confused: [2200, 3800],
  proud: [3500, 6000],
  playful: [1500, 3000],
  celebrate: [1400, 2600],
};
const DEFAULT_POSE_HOLD: Range = [2500, 5000];

const BLINK: Partial<Record<EngineState, Range | null>> = {
  sleeping: null,
  waking: null,
  drowsy: null,
  happy: null,
  laughing: null,
  humming: null,
  bouncing: null,
  'powering-down': null,
  idle: [2500, 6000],
  listening: [2500, 5000],
  thinking: [3000, 6500],
  working: [2800, 5500],
  writing: [3000, 6000],
  loading: [3500, 7000],
  sad: [3000, 5000],
};
const DEFAULT_BLINK: Range = [3000, 6500];

const BLINK_LENGTH: Partial<Record<EngineState, number>> = { sad: 520, loading: 340 };
const BLINK_MS = 220;

const DAMPING = 0.62;
const MAX_OVERSHOOT = 1.12;
export const PULSE_MS = 260;
const GLINT_MIN_PX = 28;
export const DEFAULT_SPRING = 9;
export const DEFAULT_ROLL = -14;

export type Rand = () => number;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const pick = ([lo, hi]: Range, rand: Rand) => lo + rand() * (hi - lo);
const clone = (rings: Ring[]): Ring[] =>
  rings.map((r) => r.map((p): [number, number] => [p[0], p[1]]));

export type FrameState = {
  current: Ring[];
  target: Ring[];
  currentGaze: number[];
  targetGaze: number[];
  expression: Expression;
  poseIndex: number;
  morph: number;
  velocity: number;
  travel: number;
  blinkStart: number | null;
  spinStart: number | null;
  spinDuration: number;
  last: number;
  morphStart: number;
  fromExpression: Expression;
};

export function createFrame(
  state: EngineState,
  eyeStyle: EyeStyle,
  expression?: Expression,
): FrameState {
  const start = expression ?? POOLS[state][0].e;
  return {
    current: clone(EYES[eyeStyle][start]),
    target: EYES[eyeStyle][start],
    currentGaze: [...GAZE[start]],
    targetGaze: [...GAZE[start]],
    expression: start,
    poseIndex: 0,
    morph: 1,
    velocity: 0,
    travel: 0,
    blinkStart: null,
    spinStart: null,
    spinDuration: 900,
    last: 0,
    morphStart: -Infinity,
    fromExpression: start,
  };
}

export function lookTarget(pose: Pose, rand: Rand): [number, number] {
  if (pose.at) return pose.at;
  const look = pose.look;
  if (!look) return [0, 0];
  const side = rand() < 0.5 ? -1 : 1;
  const r = rand;
  if (look === 'up')
    return [side * (0.2 + r() * 0.5) * GAZE_TRAVEL.x, -(0.4 + r() * 0.6) * GAZE_TRAVEL.y];
  if (look === 'drift') return [(r() - 0.5) * 10, (r() - 0.5) * 6];
  if (look === 'saccade') return [(r() - 0.5) * 7, (r() - 0.5) * 4];
  return [side * (0.5 + r() * 0.5) * GAZE_TRAVEL.x, (r() - 0.6) * 0.5 * GAZE_TRAVEL.y];
}

export function selectExpression(
  e: FrameState,
  eyeStyle: EyeStyle,
  name: Expression,
  look: [number, number],
  now: number,
): boolean {
  const rings = EYES[eyeStyle][name];
  const authored = GAZE[name];
  const targetGaze = [authored[0] + look[0], authored[1] + look[1]];
  if (
    rings === e.target &&
    targetGaze[0] === e.targetGaze[0] &&
    targetGaze[1] === e.targetGaze[1] &&
    e.morph >= 1
  )
    return false;
  const from = { rings: displayed(e), gaze: displayedGaze(e) };
  e.current = from.rings;
  e.currentGaze = from.gaze;
  e.target = rings;
  e.targetGaze = targetGaze;
  e.travel = faceTravelUnits(from, { rings, gaze: targetGaze });
  if (name !== e.expression) {
    e.fromExpression = e.expression;
    e.morphStart = now;
  }
  e.expression = name;
  e.morph = 0;
  e.velocity = 0;
  e.last = now;
  return true;
}

export function cyclesPoses(state: EngineState): boolean {
  return POOLS[state].length >= 2;
}

export function poseDelay(state: EngineState, poseIndex: number, rand: Rand): number {
  const hold = POSE_HOLD[state] ?? DEFAULT_POSE_HOLD;
  return pick(IN_ORDER.has(state) ? hold : holdFor(poseIndex, hold), rand);
}

export function advancePose(
  e: FrameState,
  state: EngineState,
  rand: Rand,
): { pose: Pose; look: [number, number] } {
  const pool = POOLS[state];
  const next = IN_ORDER.has(state)
    ? (e.poseIndex + 1) % pool.length
    : e.poseIndex !== 0
      ? 0
      : 1 + Math.floor(rand() * (pool.length - 1));
  e.poseIndex = next;
  const pose = pool[next]!;
  return { pose, look: lookTarget(pose, rand) };
}

export function blinkCadence(state: EngineState): Range | null {
  return (state in BLINK ? BLINK[state] : DEFAULT_BLINK) ?? null;
}

export function blinkDelay(cadence: Range, rand: Rand): number {
  return pick(cadence, rand);
}

export type StepInput = { spring: number; still: boolean };

export function step(e: FrameState, now: number, input: StepInput): number {
  const dt = Math.min(Math.max(now - e.last, 0) / 1000, 0.05);
  const f = input.spring;
  e.last = now;
  if (input.still) {
    e.morph = 1;
    e.velocity = 0;
    e.blinkStart = null;
    e.spinStart = null;
  } else {
    e.velocity += (-2 * DAMPING * f * e.velocity - f * f * (e.morph - 1)) * dt;
    e.morph += e.velocity * dt;
    const settled =
      Math.abs(1 - e.morph) * e.travel < 0.05 && Math.abs(e.velocity) * e.travel < 0.5;
    if (settled || !Number.isFinite(e.morph)) {
      e.morph = 1;
      e.velocity = 0;
    }
  }

  let spinTurn = 0;
  if (e.spinStart !== null) {
    const tt = (now - e.spinStart) / e.spinDuration;
    if (tt >= 1) e.spinStart = null;
    else spinTurn = 360 * tt;
  }
  return spinTurn;
}

export function faceMoving(e: FrameState, now: number): boolean {
  const pulsing = now - e.morphStart < PULSE_MS;
  return e.morph < 1 || pulsing || e.blinkStart !== null || e.spinStart !== null;
}

export type Aim = { gaze?: { x?: number; y?: number }; turn?: number };

export function orientationOf(e: FrameState, aim: Aim, spinTurn: number): Orientation {
  const g = displayedGaze(e);
  const right = g[0]! + clamp(aim.gaze?.x ?? 0, -1, 1) * GAZE_TRAVEL.x;
  const down = g[1]! + clamp(aim.gaze?.y ?? 0, -1, 1) * GAZE_TRAVEL.y;
  return {
    yaw:
      clamp(REST_GAZE.yaw + right, GAZE_RANGE.yaw[0], GAZE_RANGE.yaw[1]) +
      (aim.turn ?? 0) +
      spinTurn,
    pitch: clamp(REST_GAZE.pitch - down, GAZE_RANGE.pitch[0], GAZE_RANGE.pitch[1]),
    roll: REST_GAZE.roll,
  };
}

export type EyeGeometry = {
  ring: Ring;
  z: number;
  visible: boolean;
  glint: { cx: number; cy: number; r: number };
};

export type EyesInput = { state: EngineState; eyeScale: number; reduced: boolean; sizePx: number };

export function eyesAt(
  e: FrameState,
  now: number,
  orientation: Orientation,
  input: EyesInput,
): { eyes: EyeGeometry[]; glint: number } {
  const base = input.eyeScale;
  const blink = blinkScale(e, input.state, now);
  const t = (now - e.morphStart) / PULSE_MS;
  const pulse = t >= 0 && t < 1 && !input.reduced ? Math.sin(Math.PI * t) * 0.14 : 0;
  const sx = base * (1 - pulse * 0.35);
  const sy = base * blink * (1 + pulse);
  const m = clamp(e.morph, 0, 1);
  const glint =
    input.sizePx < GLINT_MIN_PX
      ? 0
      : ((e.expression === 'plead' ? m : 0) + (e.fromExpression === 'plead' ? 1 - m : 0)) *
        clamp(blink * 1.5 - 0.5, 0, 1);

  const eyes = displayed(e).map((ring): EyeGeometry => {
    const projected = projectRing(ring, orientation, sx, sy);
    const box = boundsOf(projected.ring);
    const w = box.maxX - box.minX;
    return {
      ring: projected.ring,
      z: projected.z,
      visible: projected.z > 2,
      glint: { cx: box.minX + w * 0.34, cy: box.minY + (box.maxY - box.minY) * 0.28, r: w * 0.17 },
    };
  });
  return { eyes, glint };
}

export function bodyYawFor(yaw: number): number {
  return clamp(yaw, BODY_YAWS[0], BODY_YAWS[BODY_YAWS.length - 1]!);
}

export function signatureYaw(state: EngineState): number {
  return clamp(REST_GAZE.yaw + GAZE[POOLS[state][0].e][0], GAZE_RANGE.yaw[0], GAZE_RANGE.yaw[1]);
}

export function silhouetteAt(body: BodyShape, yaw: number): number[] {
  return ringAtYaw(BODY_YAWS, body.rings, bodyYawFor(yaw));
}

export function blinkScale(e: FrameState, state: EngineState, now: number): number {
  if (e.blinkStart === null) return 1;
  const t = (now - e.blinkStart) / (BLINK_LENGTH[state] ?? BLINK_MS);
  if (t >= 1) {
    e.blinkStart = null;
    return 1;
  }
  return Math.max(t < 0.42 ? 1 - t / 0.42 : (t - 0.42) / 0.58, 0.04);
}

export function displayed(e: { current: Ring[]; target: Ring[]; morph: number }): Ring[] {
  const m = clamp(e.morph, 0, MAX_OVERSHOOT);
  return e.current.map((ring, eye) =>
    ring.map((p, i): [number, number] => {
      const t = e.target[eye]![i]!;
      return [p[0] + (t[0] - p[0]) * m, p[1] + (t[1] - p[1]) * m];
    }),
  );
}

const towards = (from: number[], to: number[], morph: number) =>
  from.map((v, i) => v + (to[i]! - v) * clamp(morph, 0, MAX_OVERSHOOT));
export const displayedGaze = (e: { currentGaze: number[]; targetGaze: number[]; morph: number }) =>
  towards(e.currentGaze, e.targetGaze, e.morph);

function holdFor(poseIndex: number, hold: Range): Range {
  return poseIndex === 0 ? hold : [Math.max(1000, hold[0] * 0.7), Math.min(3000, hold[1] * 0.8)];
}

function boundsOf(ring: Ring) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

export type Affine = [number, number, number, number, number, number];

const multiply = (m: Affine, n: Affine): Affine => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const translate = (x: number, y: number): Affine => [1, 0, 0, 1, x, y];
const scale = (s: number): Affine => [s, 0, 0, s, 0, 0];
const rotateAbout = (degrees: number, cx: number, cy: number): Affine => {
  const a = (degrees * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return multiply(multiply(translate(cx, cy), [cos, sin, -sin, cos, 0, 0]), translate(-cx, -cy));
};
export const applyAffine = (m: Affine, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

export function stillTransforms(
  body: BodyShape,
  sizePx: number,
  roll = DEFAULT_ROLL,
): { body: Affine; eyes: Affine } {
  const view = multiply(scale(sizePx / VIEW_SPAN), translate(15, 15));
  const bodyMatrix = roll ? multiply(view, rotateAbout(roll, FACE_BOX / 2, FACE_BOX / 2)) : view;
  const a = body.anchor;
  const anchor = multiply(
    multiply(translate(a.x, a.y), scale(a.scale)),
    translate(-FACE_CENTRE[0], -FACE_CENTRE[1]),
  );
  return { body: bodyMatrix, eyes: multiply(bodyMatrix, anchor) };
}

export function restPose(
  body: BodyShape,
  eyeStyle: EyeStyle,
  eyeScale: number,
): { orientation: Orientation; silhouette: number[]; eyes: EyeGeometry[] } {
  const frame = createFrame('idle', eyeStyle);
  const orientation = orientationOf(frame, {}, 0);
  const { eyes } = eyesAt(frame, 0, orientation, {
    state: 'idle',
    eyeScale,
    reduced: true,
    sizePx: 96,
  });
  return { orientation, silhouette: silhouetteAt(body, orientation.yaw), eyes };
}
