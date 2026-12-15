// Adapted from milind-soni/OpenMausBot src/components/CursorAvatar.tsx @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BODY_SHAPES } from './bodies';
import { useOnChange } from '@/lib';
import { ringPath } from './body-path';
import { faceClock, usePrefersReducedMotion, type FaceTicket } from './clock';
import { FACE_BOX, type Expression } from './eyes';
import {
  DEFAULT_ROLL,
  DEFAULT_SPRING,
  POOLS,
  advancePose,
  blinkCadence,
  blinkDelay,
  createFrame,
  cyclesPoses,
  lookTarget,
  poseDelay,
  selectExpression as selectFrameExpression,
  signatureYaw,
  silhouetteAt,
} from './face-frame';
import { VIEW_SPAN, frameFloorMs, nextFrameAt } from './motion';
import {
  type BotFaceEngineHandle,
  type BotFaceEngineProps,
  anchorTransform,
} from './bot-face-engine-contract';
export {
  anchorTransform,
  type BotFaceEngineProps,
  type BotFaceEngineHandle,
} from './bot-face-engine-contract';

import { FacePaint, FaceSurface } from './FaceSurface';
import { renderFace, type RenderFrame } from './render-face';

const VIEW_BOX = `-15 -15 ${VIEW_SPAN} ${VIEW_SPAN}`;

export { ENGINE_STATES, POOLS } from './face-frame';

export type { EngineState, Look, Pose } from './face-frame';

export const BotFaceEngine = React.forwardRef<BotFaceEngineHandle, BotFaceEngineProps>(
  function BotFaceEngine(
    {
      state = 'idle',
      expression,
      eyeStyle = 'pill',
      size = 160,
      gaze,
      turn = 0,
      roll = DEFAULT_ROLL,
      flip = false,
      spring = DEFAULT_SPRING,
      eyeScale = 1,
      motion,
      effects = true,
      glyphs = true,
      autoBlink = true,
      autoExpression = true,
      performance: performanceProp,
      paused = false,
      body = BODY_SHAPES.blob,
      room = false,
      gradient,
      edge,
      eyeColor = '#141418',
      title,
      className,
      style,
    },
    ref,
  ) {
    const reactId = useId();
    const uid = useMemo(() => 'face' + reactId.replace(/[^a-zA-Z0-9]/g, ''), [reactId]);
    const svg = useRef<SVGSVGElement | null>(null);
    const eye0 = useRef<SVGPathElement | null>(null);
    const eye1 = useRef<SVGPathElement | null>(null);
    const glint0 = useRef<SVGCircleElement | null>(null);
    const glint1 = useRef<SVGCircleElement | null>(null);
    const bodyPath = useRef<SVGPathElement | null>(null);
    const clipPath = useRef<SVGPathElement | null>(null);
    const bodyGroup = useRef<SVGGElement | null>(null);
    const bodyContent = useRef<SVGGElement | null>(null);
    const trailLayer = useRef<SVGGElement | null>(null);
    const confettiLayer = useRef<SVGGElement | null>(null);
    const glyphLayer = useRef<SVGGElement | null>(null);
    const ticket = useRef<FaceTicket | null>(null);

    const reduced = usePrefersReducedMotion();
    const motionStrength = motion ?? (reduced ? 0 : 1);
    const paint = `url(#${uid}-grad)`;
    const perform = !reduced && motionStrength > 0 ? performanceProp : undefined;
    const props = {
      perform,
      state,
      eyeStyle,
      gaze,
      turn,
      roll,
      spring,
      eyeScale,
      paused,
      reduced,
      motionStrength,
      effects,
      glyphs,
      paint,
      body,
      sizePx: size,
    };

    const [initial] = useState((): RenderFrame => ({
      ...createFrame(state, eyeStyle, expression),
      oneOff: null,
      stateStart: 0,
      lastState: state,
      lastBodyTransform: '',
      lastBodyYaw: NaN,
      lastBody: null,
      faceStale: true,
      faceMoving: false,
      effectsStill: '',
      playback: null,
      performed: null,
      painted: false,
      props,
    }));
    const [startingExpression] = useState(initial.expression);
    const engine = useRef(initial);
    useLayoutEffect(() => {
      engine.current.props = props;
    });
    const outline = () => ringPath(silhouetteAt(body, signatureYaw(state)));
    const [initialPath, setInitialPath] = useState(outline);
    useOnChange(body, () => setInitialPath(outline()));

    const wake = () =>
      ticket.current?.wake(
        nextFrameAt(performance.now(), frameFloorMs(engine.current.props.sizePx)),
      );

    const selectExpression = (name: Expression, look: [number, number] = [0, 0]) => {
      const e = engine.current;
      if (!selectFrameExpression(e, e.props.eyeStyle, name, look, performance.now())) return;
      svg.current?.setAttribute('data-expression', name);
      wake();
    };

    React.useImperativeHandle(
      ref,
      () => ({
        blink: () => {
          if (engine.current.props.reduced) return;
          engine.current.blinkStart = performance.now();
          wake();
        },
        spin: (durationMs = 900) => {
          if (engine.current.props.reduced) return;
          engine.current.spinDuration = durationMs;
          engine.current.spinStart = performance.now();
          wake();
        },
        setExpression: (name) => selectExpression(name),
        play: (kind) => {
          const p = engine.current.props;
          if (p.reduced || p.paused || p.motionStrength <= 0) return;
          engine.current.oneOff = { kind, start: performance.now() };
          wake();
        },
      }),
      [],
    );

    useEffect(() => {
      engine.current.poseIndex = 0;
      const first = POOLS[state][0];
      if (expression !== undefined) selectExpression(expression);
      else selectExpression(first.e, lookTarget({ ...first, look: undefined }, Math.random));
    }, [state, expression, eyeStyle, reduced]);

    const performing = perform !== undefined;
    useEffect(() => {
      if (
        performing ||
        !autoExpression ||
        expression !== undefined ||
        paused ||
        reduced ||
        !cyclesPoses(state)
      )
        return;
      let timer: ReturnType<typeof setTimeout>;
      const tick = () => {
        timer = setTimeout(
          () => {
            const { pose, look } = advancePose(engine.current, state, Math.random);
            selectExpression(pose.e, look);
            tick();
          },
          poseDelay(state, engine.current.poseIndex, Math.random),
        );
      };
      tick();
      return () => clearTimeout(timer);
    }, [state, autoExpression, expression, paused, reduced, performing]);

    useEffect(() => {
      const cadence = blinkCadence(state);
      if (!autoBlink || !cadence || paused || reduced) return;
      let timer: ReturnType<typeof setTimeout>;
      const tick = () => {
        timer = setTimeout(
          () => {
            engine.current.blinkStart = performance.now();
            wake();
            tick();
          },
          blinkDelay(cadence, Math.random),
        );
      };
      tick();
      return () => clearTimeout(timer);
    }, [state, autoBlink, paused, reduced]);

    useEffect(() => {
      engine.current.faceStale = true;
      wake();
    }, [
      state,
      expression,
      eyeStyle,
      gaze?.x,
      gaze?.y,
      turn,
      roll,
      eyeScale,
      paused,
      reduced,
      motionStrength,
      effects,
      glyphs,
      paint,
      size,
      body,
      perform?.seed,
      perform?.state,
      perform?.words,
    ]);

    useEffect(() => {
      const frame = renderFace(engine.current, {
        svg: svg.current,
        eye0: eye0.current,
        eye1: eye1.current,
        glint0: glint0.current,
        glint1: glint1.current,
        bodyPath: bodyPath.current,
        clipPath: clipPath.current,
        bodyGroup: bodyGroup.current,
        bodyContent: bodyContent.current,
        trailLayer: trailLayer.current,
        confettiLayer: confettiLayer.current,
        glyphLayer: glyphLayer.current,
      });
      engine.current.last = performance.now();
      const added = faceClock().add(frame, svg.current);
      ticket.current = added;
      return () => {
        added.remove();
        ticket.current = null;
      };
    }, []);

    const dimension = `${size}px`;
    const fill = gradient ?? ['#888', '#888', '#888'];

    return (
      <svg
        ref={svg}
        viewBox={VIEW_BOX}
        width={dimension}
        height={dimension}
        className={className}
        style={style}
        overflow="visible"
        data-state={state}
        data-expression={startingExpression}
        role={title ? 'img' : undefined}
        aria-label={title ?? undefined}
        aria-hidden={title ? undefined : true}
      >
        <defs>
          <FacePaint uid={uid} room={room} fill={fill} />
          <clipPath id={`${uid}-clip`}>
            <path ref={clipPath} d={initialPath} />
          </clipPath>
        </defs>
        <g transform={flip ? `translate(${FACE_BOX} 0) scale(-1 1)` : undefined}>
          <g ref={trailLayer} />
          <g ref={bodyGroup}>
            <g ref={bodyContent} fill={room ? paint : undefined}>
              <FaceSurface
                uid={uid}
                room={room}
                bodyPath={bodyPath}
                initialPath={initialPath}
                paint={paint}
                edge={edge}
              />
              <g clipPath={`url(#${uid}-clip)`}>
                <g transform={anchorTransform(body.anchor)}>
                  <path ref={eye0} fill={eyeColor} />
                  <path ref={eye1} fill={eyeColor} />
                  <circle ref={glint0} fill="#ffffff" r="0" />
                  <circle ref={glint1} fill="#ffffff" r="0" />
                </g>
              </g>
            </g>
            <g ref={glyphLayer} style={{ opacity: 0 }} />
          </g>
          <g ref={confettiLayer} />
        </g>
      </svg>
    );
  },
);

export type { OneOff } from './motion';
