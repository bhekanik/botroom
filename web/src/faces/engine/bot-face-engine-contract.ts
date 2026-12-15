// Adapted from milind-soni/OpenMausBot src/components/CursorAvatar.tsx @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)
import type React from 'react';
import type { PerformancePlayback, FacePerformance } from './performance-playback';
import { type PerformanceFrame } from './performance';
import type { EyeStyle } from '../face-spec';
import { type BodyShape } from './bodies';
import { FACE_CENTRE, type Expression, type Ring } from './eyes';
import { type EngineState, type FrameState } from './face-frame';
import { type OneOff } from './motion';

export const toPath = (ring: Ring) =>
  'M' + ring.map((p) => p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join('L') + 'Z';

export const anchorTransform = (a: { x: number; y: number; scale: number }) =>
  `translate(${a.x} ${a.y}) scale(${a.scale}) translate(${-FACE_CENTRE[0]} ${-FACE_CENTRE[1]})`;

export interface BotFaceEngineProps {
  state?: EngineState;
  expression?: Expression;
  eyeStyle?: EyeStyle;
  size?: number;
  gaze?: { x?: number; y?: number };
  turn?: number;
  roll?: number;
  flip?: boolean;
  spring?: number;
  eyeScale?: number;
  motion?: number;
  effects?: boolean;
  glyphs?: boolean;
  autoBlink?: boolean;
  autoExpression?: boolean;
  performance?: FacePerformance | undefined;
  paused?: boolean;
  body?: BodyShape;
  room?: boolean;
  gradient?: [string, string, string];
  edge?: string;
  eyeColor?: string;
  title?: string | null;
  className?: string;
  style?: React.CSSProperties;
}

export interface BotFaceEngineHandle {
  blink: () => void;
  spin: (durationMs?: number) => void;
  setExpression: (expression: Expression) => void;
  play: (motion: OneOff) => void;
}

export type Frame = FrameState & {
  oneOff: { kind: OneOff; start: number } | null;
  stateStart: number;
  lastState: EngineState;
  lastBodyTransform: string;
  lastBodyYaw: number;
  lastBody: BodyShape | null;
  faceStale: boolean;
  faceMoving: boolean;
  effectsStill: string;
  playback: PerformancePlayback | null;
  performed: PerformanceFrame | null;
  painted: boolean;
};
