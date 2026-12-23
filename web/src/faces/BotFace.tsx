import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';

import type { ActivityState } from './activity';
import { ACTIVITY_POSE, DONE_MS, GREET_MS } from './activity-pose';
import { PERFORMING } from './engine/performance';
import { residentShape } from './engine/resident-shape';
import { BODY_SHAPES } from './engine/bodies';
import { BotFaceEngine, type BotFaceEngineHandle } from './engine/BotFaceEngine';
import { COLOR_HEX, COLOR_HEX_LIGHT, EYE_COLOR, IVORY_EDGE, type FaceSpec } from './face-spec';
import { useDocumentTheme } from './use-document-theme';
import { cn } from '@/lib';

export type BotFaceProps = {
  face: FaceSpec;
  state: ActivityState;
  size: number;
  paused?: boolean;
  label?: string;
  className?: string;
  gaze?: { x: number; y: number };
  room?: { rise: number; width: number };
  greet?: boolean;
  voicePose?: 'listening' | 'speaking' | null;
  perform?: { seed: string; words: string; active?: boolean };
};

function resolveFacePose(shown: ActivityState, voicePose: 'listening' | 'speaking' | null) {
  if (voicePose === 'listening')
    return { engine: 'listening' as const, expression: 'wide' as const };
  if (voicePose === 'speaking') return { engine: 'humming' as const, expression: 'rest' as const };
  return ACTIVITY_POSE[shown];
}

export function BotFace({
  face,
  state,
  size,
  paused = false,
  label,
  className,
  gaze,
  room,
  greet = false,
  voicePose = null,
  perform,
}: BotFaceProps) {
  const engine = useRef<BotFaceEngineHandle>(null);
  const theme = useDocumentTheme();
  const shown = useShownState(state);
  const greeting = useGreeting(greet, engine);
  usePlayOnArrival(state, engine);

  const original = BODY_SHAPES[face.body];
  const body = useMemo(
    () => (room ? residentShape(original, room.rise, room.width) : original),
    [original, room],
  );
  const pose = resolveFacePose(shown, voicePose);
  const quiet = perform !== undefined && (perform.active === false || !PERFORMING.has(shown));
  const expression = voicePose
    ? pose.expression
    : quiet
      ? pose.expression
      : greeting
        ? 'wink'
        : undefined;
  return (
    <BotFaceEngine
      ref={engine}
      state={pose.engine}
      expression={expression}
      motion={quiet ? 0 : undefined}
      autoBlink={!quiet}
      autoExpression={!quiet}
      performance={perform && !quiet ? { ...perform, state: shown } : undefined}
      eyeStyle={face.eyes}
      room={!!room}
      glyphs={!room}
      eyeScale={face.eyeScale}
      size={size}
      gaze={gaze}
      paused={paused}
      body={body}
      gradient={flat((theme === 'light' ? COLOR_HEX_LIGHT : COLOR_HEX)[face.color])}
      edge={theme === 'light' && face.color === 'ivory' ? IVORY_EDGE : undefined}
      eyeColor={EYE_COLOR}
      title={label ?? null}
      className={cn('size-(--bot-face-size)', className)}
      style={{ '--bot-face-size': `${size}px` } as CSSProperties}
    />
  );
}

const flat = (hex: string): [string, string, string] => [hex, hex, hex];

function useShownState(state: ActivityState): ActivityState {
  const [celebrating, setCelebrating] = useState(state === 'done');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (state === 'done') {
      clearTimeout(timer.current);
      setCelebrating(true);
      timer.current = setTimeout(() => setCelebrating(false), DONE_MS);
    } else if (state !== 'idle') {
      clearTimeout(timer.current);
      setCelebrating(false);
    }
  }, [state]);
  useEffect(() => () => clearTimeout(timer.current), []);

  if (celebrating) return 'done';
  return state === 'done' ? 'idle' : state;
}

function usePlayOnArrival(state: ActivityState, engine: RefObject<BotFaceEngineHandle | null>) {
  const previous = useRef<ActivityState | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = state;
    if (before === null || before === state) return;
    if (state === 'needs-you') engine.current?.play('wiggle');
    else if (state === 'done') engine.current?.play('hop');
  }, [state, engine]);
}

function useGreeting(greet: boolean, engine: RefObject<BotFaceEngineHandle | null>): boolean {
  const [greetOnMount] = useState(greet);
  const [greeting, setGreeting] = useState(greetOnMount);
  useEffect(() => {
    if (!greetOnMount) return;
    engine.current?.play('greet');
    const timer = setTimeout(() => setGreeting(false), GREET_MS);
    return () => clearTimeout(timer);
  }, [greetOnMount, engine]);
  return greeting;
}
