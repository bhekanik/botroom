import type { ActivityState } from '../../../src/faces/activity';
import { ACTIVITY_STATES } from '../../../src/faces/activity';
import { ACTIVITY_POSE, DONE_MS } from '../../../src/faces/activity-pose';
import { BODY_SHAPES, BODY_YAWS } from '../../../src/faces/engine/bodies';
import { ringAtYaw } from '../../../src/faces/engine/body-path';
import {
  EYES,
  EXPRESSIONS,
  FACE_BOX,
  FACE_CENTRE,
  GAZE,
  GAZE_TRAVEL,
} from '../../../src/faces/engine/eyes';
import {
  DEFAULT_ROLL,
  DEFAULT_SPRING,
  POOLS,
  advancePose,
  applyAffine,
  blinkCadence,
  blinkDelay,
  bodyYawFor,
  createFrame,
  cyclesPoses,
  eyesAt,
  lookTarget,
  orientationOf,
  poseDelay,
  selectExpression,
  step,
  stillTransforms,
  type Affine,
  type EngineState,
  type FrameState,
} from '../../../src/faces/engine/face-frame';
import {
  MOTION,
  ONE_OFF_MS,
  VIEW_SPAN,
  bodyTransform,
  frameFloorMs,
  morphUnitsPerMs,
  nextFaceFrame,
  oneOffTransform,
  type OneOff,
} from '../../../src/faces/engine/motion';
import {
  BODIES,
  COLORS,
  EYE_STYLES,
  fnv1a,
  type BodyId,
  type ColorId,
  type EyeStyle,
} from '../../../src/faces/face-spec';
import { mulberry32 } from '@/lib';
import { TURN_MS, beats, performanceAt, turns } from '../../../src/faces/engine/performance';
import { FIXTURE_SIZE } from './native-data';

const multiply = (m: Affine, n: Affine): Affine => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

export function parseTransform(text: string): Affine {
  let m = IDENTITY;
  for (const [, op, args] of text.matchAll(/(translate|rotate|scale)\(([^)]*)\)/g)) {
    const n = args!
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (op === 'translate') m = multiply(m, [1, 0, 0, 1, n[0]!, n[1] ?? 0]);
    else if (op === 'scale') m = multiply(m, [n[0]!, 0, 0, n[1] ?? n[0]!, 0, 0]);
    else {
      const a = (n[0]! * Math.PI) / 180;
      const [cx, cy] = [n[1] ?? 0, n[2] ?? 0];
      m = multiply(
        multiply(multiply(m, [1, 0, 0, 1, cx, cy]), [
          Math.cos(a),
          Math.sin(a),
          -Math.sin(a),
          Math.cos(a),
          0,
          0,
        ]),
        [1, 0, 0, 1, -cx, -cy],
      );
    }
  }
  return m;
}

export const BOTROOM_ENGINE_STATES = [
  ...new Set(ACTIVITY_STATES.map((s) => ACTIVITY_POSE[s].engine)),
];

export function eyesFixtures() {
  return {
    gazeTravel: GAZE_TRAVEL,
    expressions: EXPRESSIONS.map((expression) => ({
      expression,
      gaze: GAZE[expression],
      rings: Object.fromEntries(
        EYE_STYLES.map((style) => [style, EYES[style][expression].map((ring) => ring.flat())]),
      ),
    })),
  };
}

const SIZES = [20, 28, 32, 44, 64, 96];

export function motionFixtures() {
  const times = Array.from({ length: 25 }, (_, i) => i * 250);
  const states = BOTROOM_ENGINE_STATES.map((state) => ({
    state,
    strengths: [1, 0.5].map((strength) => ({
      strength,
      matrices: times.map((t) => parseTransform(bodyTransform(MOTION[state], t, strength))),
    })),
  }));
  const oneOffs = (Object.keys(ONE_OFF_MS) as OneOff[]).map((kind) => {
    const at = Array.from({ length: Math.ceil(ONE_OFF_MS[kind] / 40) + 1 }, (_, i) => i * 40);
    return {
      kind,
      times: at,
      matrices: at.map((t) => parseTransform(oneOffTransform(kind, t, 1))),
    };
  });
  const cadence = BOTROOM_ENGINE_STATES.flatMap((state) =>
    SIZES.map((sizePx) => ({
      state,
      sizePx,
      floor: frameFloorMs(sizePx),
      still: nextFaceFrame(1000, cadenceInput(state, sizePx, 0)),
      morphing: nextFaceFrame(
        1000,
        cadenceInput(state, sizePx, morphUnitsPerMs(0, 0.3, DEFAULT_SPRING, 40)),
      ),
      blinking: nextFaceFrame(1000, {
        ...cadenceInput(state, sizePx, 0),
        blinkingOrSpinning: true,
      }),
    })),
  );
  return { times, states, oneOffs, cadence };
}

function cadenceInput(state: EngineState, sizePx: number, faceUnitsPerMs: number) {
  return {
    motion: MOTION[state],
    effects: undefined,
    stateElapsedMs: 1000,
    strength: 1,
    showEffects: false,
    showGlyphs: false,
    sizePx,
    faceUnitsPerMs,
    blinkingOrSpinning: false,
  };
}

export type TraceSpec = {
  name: string;
  id: string;
  body: BodyId;
  color: ColorId;
  eyes: EyeStyle;
  eyeScale: number;
  reduced: boolean;
  script: { frame: number; state: ActivityState }[];
  initial: ActivityState;
};

export const frameTime = (k: number) => (k * 1000) / 60;
export const TRACE_FRAMES = [1, 4, 9, 16, 30, 48, 90, 180, 300];

export class FaceDriver {
  frame: FrameState;
  activity: ActivityState;
  engineState: EngineState;
  celebrateUntil: number | null = null;
  stateStart = 0;
  nextPose = Infinity;
  nextBlink = Infinity;
  oneOff: { kind: OneOff; start: number } | null = null;
  readonly rand: () => number;

  constructor(
    readonly spec: Pick<TraceSpec, 'id' | 'eyes' | 'reduced'>,
    initial: ActivityState,
  ) {
    this.rand = mulberry32(fnv1a(spec.id));
    this.activity = initial;
    if (initial === 'done') this.celebrateUntil = DONE_MS;
    this.engineState = ACTIVITY_POSE[this.shown()].engine;
    this.frame = createFrame(this.engineState, spec.eyes);
    const first = POOLS[this.engineState][0];
    selectExpression(
      this.frame,
      spec.eyes,
      first.e,
      lookTarget({ ...first, look: undefined }, this.rand),
      0,
    );
    this.schedule(0);
  }

  shown(): ActivityState {
    if (this.celebrateUntil !== null) return 'done';
    return this.activity === 'done' ? 'idle' : this.activity;
  }

  setActivity(state: ActivityState, now: number) {
    this.advanceTo(now);
    const before = this.activity;
    this.activity = state;
    if (state === 'done') this.celebrateUntil = now + DONE_MS;
    else if (state !== 'idle') this.celebrateUntil = null;
    if (before !== state && !this.spec.reduced) {
      if (state === 'needs-you') this.oneOff = { kind: 'wiggle', start: now };
      else if (state === 'done') this.oneOff = { kind: 'hop', start: now };
    }
    this.syncEngineState(now);
  }

  private syncEngineState(now: number) {
    const next = ACTIVITY_POSE[this.shown()].engine;
    if (next === this.engineState) return;
    this.engineState = next;
    this.frame.poseIndex = 0;
    const first = POOLS[next][0];
    selectExpression(
      this.frame,
      this.spec.eyes,
      first.e,
      lookTarget({ ...first, look: undefined }, this.rand),
      now,
    );
    this.schedule(now);
  }

  private schedule(now: number) {
    this.stateStart = now;
    const reduced = this.spec.reduced;
    this.nextPose =
      !reduced && cyclesPoses(this.engineState)
        ? now + poseDelay(this.engineState, 0, this.rand)
        : Infinity;
    const cadence = blinkCadence(this.engineState);
    this.nextBlink = !reduced && cadence ? now + blinkDelay(cadence, this.rand) : Infinity;
  }

  advanceTo(now: number) {
    for (;;) {
      const overlay = this.celebrateUntil ?? Infinity;
      const due = Math.min(overlay, this.nextPose, this.nextBlink);
      if (due > now) return;
      if (overlay === due) {
        this.celebrateUntil = null;
        this.syncEngineState(due);
      } else if (this.nextPose === due) {
        const { pose, look } = advancePose(this.frame, this.engineState, this.rand);
        selectExpression(this.frame, this.spec.eyes, pose.e, look, due);
        this.nextPose = due + poseDelay(this.engineState, this.frame.poseIndex, this.rand);
      } else {
        this.frame.blinkStart = due;
        this.nextBlink = due + blinkDelay(blinkCadence(this.engineState)!, this.rand);
      }
    }
  }

  render(now: number, body: BodyId, eyeScale: number, sizePx: number) {
    this.advanceTo(now);
    const reduced = this.spec.reduced;
    if (reduced) this.oneOff = null;
    const spinTurn = step(this.frame, now, { spring: DEFAULT_SPRING, still: reduced });
    const orientation = orientationOf(this.frame, {}, spinTurn);
    const { eyes, glint } = eyesAt(this.frame, now, orientation, {
      state: this.engineState,
      eyeScale,
      reduced,
      sizePx,
    });
    let oneOff = '';
    if (this.oneOff) {
      const elapsed = now - this.oneOff.start;
      oneOff = oneOffTransform(this.oneOff.kind, elapsed, reduced ? 0 : 1);
      if (elapsed >= ONE_OFF_MS[this.oneOff.kind]) this.oneOff = null;
    }
    const tilt = `rotate(${DEFAULT_ROLL} ${FACE_BOX / 2} ${FACE_BOX / 2})`;
    const loop = bodyTransform(MOTION[this.engineState], now - this.stateStart, reduced ? 0 : 1);
    const motion = parseTransform([oneOff, tilt, loop].filter(Boolean).join(' '));
    const view = multiply(
      [sizePx / VIEW_SPAN, 0, 0, sizePx / VIEW_SPAN, 0, 0],
      [1, 0, 0, 1, 15, 15],
    );
    const bodyMatrix = multiply(view, motion);
    const a = BODY_SHAPES[body].anchor;
    const eyeMatrix = multiply(
      bodyMatrix,
      multiply(multiply([1, 0, 0, 1, a.x, a.y], [a.scale, 0, 0, a.scale, 0, 0]), [
        1,
        0,
        0,
        1,
        -FACE_CENTRE[0],
        -FACE_CENTRE[1],
      ]),
    );
    return {
      orientation,
      eyes,
      glint,
      bodyMatrix,
      eyeMatrix,
      bodyYaw: bodyYawFor(orientation.yaw),
    };
  }
}

export function trace(spec: TraceSpec) {
  const driver = new FaceDriver(spec, spec.initial);
  const script = [...spec.script];
  const last = TRACE_FRAMES[TRACE_FRAMES.length - 1]!;
  const ticks = [];
  for (let k = 0; k <= last; k++) {
    const now = frameTime(k);
    while (script.length && script[0]!.frame === k) driver.setActivity(script.shift()!.state, now);
    const r = driver.render(now, spec.body, spec.eyeScale, FIXTURE_SIZE);
    if (!TRACE_FRAMES.includes(k)) continue;
    ticks.push({
      frame: k,
      engineState: driver.engineState,
      expression: driver.frame.expression,
      bodyYaw: r.bodyYaw,
      body: r.bodyMatrix,
      eyes: r.eyes.map((eye) =>
        eye.visible ? eye.ring.flatMap((p) => [...applyAffine(r.eyeMatrix, p[0], p[1])]) : [],
      ),
      glint: r.glint,
    });
  }
  return { ...spec, ticks };
}

const TRANSITIONS: Omit<TraceSpec, 'id' | 'body' | 'color' | 'eyes' | 'eyeScale' | 'reduced'>[] = [
  { name: 'idle → thinking', initial: 'idle', script: [{ frame: 30, state: 'thinking' }] },
  {
    name: 'thinking → done → idle',
    initial: 'thinking',
    script: [
      { frame: 12, state: 'done' },
      { frame: 20, state: 'idle' },
    ],
  },
  { name: 'idle → needs-you', initial: 'idle', script: [{ frame: 6, state: 'needs-you' }] },
  { name: 'needs-you → working', initial: 'needs-you', script: [{ frame: 20, state: 'working' }] },
  { name: 'working → failed', initial: 'working', script: [{ frame: 40, state: 'failed' }] },
  { name: 'dreaming → idle', initial: 'dreaming', script: [{ frame: 10, state: 'idle' }] },
];

const SCALES = [0.8, 1, 1.25];

export function traceSpecs(): TraceSpec[] {
  const base = { reduced: false, script: [] };
  const bodies = BODIES.map((body, i): TraceSpec => ({
    ...base,
    name: `${body} at idle`,
    id: `body-${body}`,
    body,
    color: COLORS[i % COLORS.length]!,
    eyes: 'pill',
    eyeScale: 1,
    initial: 'idle',
  }));
  const states = ACTIVITY_STATES.flatMap((state, i) =>
    EYE_STYLES.map((eyes, j): TraceSpec => ({
      ...base,
      name: `blob ${state} ${eyes}`,
      id: `state-${state}-${eyes}`,
      body: 'blob',
      color: COLORS[(i + j) % COLORS.length]!,
      eyes,
      eyeScale: SCALES[(i + j) % SCALES.length]!,
      initial: state,
    })),
  );
  const transitions = TRANSITIONS.map((t, i): TraceSpec => ({
    ...t,
    ...base,
    script: t.script,
    id: `transition-${i}`,
    body: BODIES[(i * 5) % BODIES.length]!,
    color: COLORS[(i * 3) % COLORS.length]!,
    eyes: EYE_STYLES[i % 3]!,
    eyeScale: 1,
  }));
  const reduced: TraceSpec[] = [
    {
      name: 'writing mount, reduced motion',
      id: 'reduced-writing',
      body: 'blob',
      color: 'sky',
      eyes: 'pill',
      eyeScale: 1,
      reduced: true,
      initial: 'writing',
      script: [],
    },
    {
      name: 'working, reduced motion',
      id: 'reduced-working',
      body: 'pebble',
      color: 'teal',
      eyes: 'pill',
      eyeScale: 1,
      reduced: true,
      initial: 'working',
      script: [],
    },
    {
      name: 'idle → needs-you, reduced motion',
      id: 'reduced-needs-you',
      body: 'cloud',
      color: 'violet',
      eyes: 'round',
      eyeScale: 1,
      reduced: true,
      initial: 'idle',
      script: [{ frame: 6, state: 'needs-you' }],
    },
  ];
  return [...bodies, ...states, ...transitions, ...reduced];
}

export function silhouetteTable() {
  const yaws = [-10, 5, 13.25, 35, 50];
  return BODIES.map((id) => ({
    id,
    yaws,
    rings: yaws.map((yaw) => ringAtYaw(BODY_YAWS, BODY_SHAPES[id].rings, yaw)),
  }));
}

export function frameFixtures() {
  return {
    size: FIXTURE_SIZE,
    frameMs: frameTime(1),
    traces: traceSpecs().map(trace),
    silhouettes: silhouetteTable(),
  };
}

export function performanceFixtures() {
  const seed = 'run-fixture-1';
  const until = 30000;
  const wordChanges = [1200, 4200, 5000, 12000, 13500];
  const turnList = turns(seed, until, wordChanges);
  const states = (['thinking', 'writing', 'working'] as const).map((state) => {
    const beatList = beats(seed, state, until);
    const times = Array.from({ length: 301 }, (_, i) => i * 40);
    return {
      state,
      beats: beatList,
      frames: times.map((t) => ({ t, ...performanceAt(state, t, beatList, turnList) })),
    };
  });
  return { seed, until, wordChanges, turns: turnList, states, spin: spinFixture() };
}

function spinFixture() {
  const body = BODY_SHAPES.blob;
  const frame = createFrame('working', 'pill');
  frame.spinStart = 0;
  frame.spinDuration = TURN_MS;
  const { eyes: eyeMatrix } = stillTransforms(body, FIXTURE_SIZE);
  return Array.from({ length: 16 }, (_, i) => i * 50).map((t) => {
    const spinTurn = step(frame, t, { spring: DEFAULT_SPRING, still: false });
    const orientation = orientationOf(frame, {}, spinTurn);
    const { eyes } = eyesAt(frame, t, orientation, {
      state: 'working',
      eyeScale: 1,
      reduced: false,
      sizePx: FIXTURE_SIZE,
    });
    return {
      t,
      spinTurn,
      yaw: orientation.yaw,
      bodyYaw: bodyYawFor(orientation.yaw),
      eyes: eyes.map((eye) =>
        eye.visible ? eye.ring.flatMap((p) => [...applyAffine(eyeMatrix, p[0], p[1])]) : [],
      ),
    };
  });
}
