// Adapted from milind-soni/OpenMausBot src/components/CursorAvatar.tsx @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)
import { PerformancePlayback } from './performance-playback';
import { TURN_MS } from './performance';
import { ringPath } from './body-path';
import { FACE_BOX } from './eyes';
import type { Orientation } from './sphere';
import { EFFECTS, glyphAmount, updateEffects } from './effects';
import {
  DEFAULT_SPRING,
  bodyYawFor,
  eyesAt,
  faceMoving,
  orientationOf,
  selectExpression as selectFrameExpression,
  silhouetteAt,
  step,
} from './face-frame';
import {
  MOTION,
  bodyTransform,
  morphUnitsPerMs,
  nextFaceFrame,
  nextFrameAt,
  oneOffTransform,
} from './motion';
import { toPath, type BotFaceEngineProps, type Frame } from './bot-face-engine-contract';

type RenderProps = Pick<BotFaceEngineProps, 'gaze' | 'spring' | 'eyeScale'> &
  Required<
    Pick<
      BotFaceEngineProps,
      'state' | 'eyeStyle' | 'turn' | 'roll' | 'paused' | 'effects' | 'glyphs' | 'body'
    >
  > & {
    perform: BotFaceEngineProps['performance'];
    reduced: boolean;
    motionStrength: number;
    paint: string;
    sizePx: number;
  };
export type RenderFrame = Frame & { props: RenderProps };

type FaceNodes = {
  svg: SVGSVGElement | null;
  eye0: SVGPathElement | null;
  eye1: SVGPathElement | null;
  glint0: SVGCircleElement | null;
  glint1: SVGCircleElement | null;
  bodyPath: SVGPathElement | null;
  clipPath: SVGPathElement | null;
  bodyGroup: SVGGElement | null;
  bodyContent: SVGGElement | null;
  trailLayer: SVGGElement | null;
  confettiLayer: SVGGElement | null;
  glyphLayer: SVGGElement | null;
};

export function renderFace(e: RenderFrame, nodes: FaceNodes): (now: number) => number {
  const drawFace = (e: RenderFrame, now: number, orientation: Orientation) => {
    const p = e.props;
    const { eyes, glint } = eyesAt(e, now, orientation, {
      state: p.state,
      eyeScale: p.eyeScale ?? 1,
      reduced: p.reduced,
      sizePx: p.sizePx,
    });
    eyes.forEach((eye, index) => {
      const el = index === 0 ? nodes.eye0 : nodes.eye1;
      const spot = index === 0 ? nodes.glint0 : nodes.glint1;
      if (!el) return;
      el.setAttribute('d', toPath(eye.ring));
      el.style.opacity = eye.visible ? '1' : '0';
      if (spot) {
        spot.setAttribute('cx', eye.glint.cx.toFixed(2));
        spot.setAttribute('cy', eye.glint.cy.toFixed(2));
        spot.setAttribute('r', eye.glint.r.toFixed(2));
        spot.style.opacity = eye.visible ? glint.toFixed(3) : '0';
      }
    });
  };

  const drawSilhouette = (e: RenderFrame, yaw: number) => {
    const body = e.props.body;
    const bodyYaw = bodyYawFor(yaw);
    if (body === e.lastBody && Math.abs(bodyYaw - e.lastBodyYaw) < 0.05) return;
    e.lastBody = body;
    e.lastBodyYaw = bodyYaw;
    const d = ringPath(silhouetteAt(body, bodyYaw));
    nodes.bodyPath?.setAttribute('d', d);
    nodes.clipPath?.setAttribute('d', d);
  };

  const drawBody = (e: RenderFrame, now: number, showEffects: boolean, showGlyphs: boolean) => {
    const p = e.props;
    if (p.state !== e.lastState) {
      e.lastState = p.state;
      e.stateStart = now;
    }
    let oneOff = '';
    if (e.oneOff) {
      oneOff = oneOffTransform(
        e.oneOff.kind,
        now - e.oneOff.start,
        p.paused ? 0 : p.motionStrength,
      );
      if (!oneOff) e.oneOff = null;
    }
    const bodyEl = nodes.bodyGroup;
    if (bodyEl) {
      const loop = e.performed
        ? ''
        : bodyTransform(MOTION[p.state] ?? {}, now - e.stateStart, p.motionStrength ?? 1);
      const performed = e.performed;
      const centre = FACE_BOX / 2;
      const beat = performed
        ? `rotate(${performed.roll.toFixed(2)} ${centre} ${centre}) translate(${centre} ${centre}) scale(${performed.scale.toFixed(4)}) translate(${-centre} ${-centre})`
        : '';
      const tilt = p.roll ? `rotate(${p.roll} ${FACE_BOX / 2} ${FACE_BOX / 2})` : '';
      const transform = [oneOff, beat, tilt, loop].filter(Boolean).join(' ');
      if (transform !== e.lastBodyTransform) {
        e.lastBodyTransform = transform;
        if (transform) bodyEl.setAttribute('transform', transform);
        else bodyEl.removeAttribute('transform');
      }
    }
    const spec = EFFECTS[p.state];
    const glyph = spec?.glyph && showGlyphs ? glyphAmount(spec.glyph, now - e.stateStart) : 0;
    const still = `${p.state}|${showEffects}|${showGlyphs}|${glyph}|${p.paint}`;
    if (!spec?.confetti && !spec?.trails && e.effectsStill === still) return;
    e.effectsStill = still;
    updateEffects({
      trails: nodes.trailLayer,
      confetti: nodes.confettiLayer,
      glyph: nodes.glyphLayer,
      bodyContent: nodes.bodyContent,
      state: p.state,
      elapsed: now - e.stateStart,
      strength: p.motionStrength ?? 1,
      paint: p.paint,
      showEffects,
      showGlyphs,
    });
  };

  return (now: number): number => {
    const p = e.props;
    if (p.paused && e.painted) {
      e.playback?.at(now, p.perform?.words ?? '', true);
      return Infinity;
    }
    if (p.perform) {
      if (
        !e.playback ||
        e.playback.seed !== p.perform.seed ||
        e.playback.state !== p.perform.state
      ) {
        e.playback = new PerformancePlayback(p.perform, now);
      }
      const before = e.performed;
      e.performed = e.playback.at(now, p.perform.words, p.paused);
      if (
        !before ||
        before.aim[0] !== e.performed.aim[0] ||
        before.aim[1] !== e.performed.aim[1] ||
        before.spinStart !== e.performed.spinStart
      )
        e.faceStale = true;
      selectFrameExpression(e, p.eyeStyle, e.performed.expression, [0, 0], now);
      nodes.svg?.setAttribute('data-expression', e.expression);
    } else {
      e.playback = null;
      e.performed = null;
    }
    const f = p.spring ?? DEFAULT_SPRING;
    const still = p.paused || p.reduced;
    if (still) e.oneOff = null;
    const spinTurn = step(e, now, { spring: f, still });

    if (e.performed?.moving || e.faceStale || e.faceMoving || faceMoving(e, now)) {
      const sample = e.performed;
      const performedTurn =
        sample?.spinStart !== null && sample?.spinStart !== undefined
          ? (360 * (e.playback!.elapsed - sample.spinStart)) / TURN_MS
          : 0;
      const orientation = orientationOf(
        e,
        sample ? { ...p, gaze: { x: sample.aim[0], y: sample.aim[1] } } : p,
        spinTurn + performedTurn,
      );
      drawFace(e, now, orientation);
      drawSilhouette(e, orientation.yaw);
    }
    e.faceStale = false;
    e.faceMoving = faceMoving(e, now);
    const showEffects = p.effects !== false && !p.paused;
    const showGlyphs = p.glyphs !== false && !p.paused && !p.reduced;
    drawBody(e, now, showEffects, showGlyphs);
    e.painted = true;
    if (p.paused) return Infinity;
    const due = nextFaceFrame(now, {
      motion: e.performed ? {} : (MOTION[p.state] ?? {}),
      effects: EFFECTS[p.state],
      stateElapsedMs: now - e.stateStart,
      strength: p.motionStrength ?? 1,
      showEffects,
      showGlyphs,
      sizePx: p.sizePx,
      faceUnitsPerMs: morphUnitsPerMs(e.velocity, e.morph, f, e.travel),
      blinkingOrSpinning: e.blinkStart !== null || e.spinStart !== null || e.oneOff !== null,
    });
    if (!e.performed) return due;
    return Math.min(due, nextFrameAt(now, e.performed.moving ? 1000 / 60 : 50));
  };
}
