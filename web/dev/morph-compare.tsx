import { useEffect, useRef, type RefObject } from 'react';

import { BODY_SHAPES, BODY_YAWS } from '../src/faces/engine/bodies';
import { ringAtYaw, ringPath } from '../src/faces/engine/body-path';
import { EYES, FACE_BOX, FACE_CENTRE, type Expression, type Ring } from '../src/faces/engine/eyes';
import { COLOR_HEX, EYE_COLOR } from '../src/faces/face-spec';
import { ORIGINAL_FACE_CENTRE, originalExpressions } from './original-eyes';

const STIFFNESS = 9;
const STEP_MS = 1400;
const ORIGINAL_SEQUENCE = [6, 19, 1, 22, 21, 5];
const BOTROOM_SEQUENCE: Expression[] = ['rest', 'happy', 'up', 'asleep', 'wide', 'squint'];
const PEBBLE = BODY_SHAPES.pebble;
const ORIGINAL_ANCHOR = { x: 113.82, y: 110.27, scale: 0.791 };

const toPath = (ring: Ring) =>
  'M' + ring.map((p) => p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join('L') + 'Z';

type EyeRefs = [RefObject<SVGPathElement | null>, RefObject<SVGPathElement | null>];

function useSpringMorph(sequence: Ring[][], left: EyeRefs[0], right: EyeRefs[1]) {
  useEffect(() => {
    if (sequence.length === 0) return;
    let from = sequence[0]!;
    let to = sequence[0]!;
    let index = 0;
    let morph = 1;
    let velocity = 0;
    let last = performance.now();
    let handle = 0;
    const timer = setInterval(() => {
      index = (index + 1) % sequence.length;
      from = from.map((ring, e) =>
        ring.map((p, i): [number, number] => [
          p[0] + (to[e]![i]![0] - p[0]) * morph,
          p[1] + (to[e]![i]![1] - p[1]) * morph,
        ]),
      );
      to = sequence[index]!;
      morph = 0;
      velocity = 0;
    }, STEP_MS);
    const frame = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      velocity += (-2 * STIFFNESS * velocity - STIFFNESS * STIFFNESS * (morph - 1)) * dt;
      morph = Math.min(morph + velocity * dt, 1.2);
      [left, right].forEach((ref, e) => {
        const ring = from[e]!.map((p, i): [number, number] => [
          p[0] + (to[e]![i]![0] - p[0]) * morph,
          p[1] + (to[e]![i]![1] - p[1]) * morph,
        ]);
        ref.current?.setAttribute('d', toPath(ring));
      });
      handle = requestAnimationFrame(frame);
    };
    handle = requestAnimationFrame(frame);
    return () => {
      clearInterval(timer);
      cancelAnimationFrame(handle);
    };
  }, [sequence, left, right]);
}

function Face({
  label,
  anchor,
  centre,
  refs,
}: {
  label: string;
  anchor: { x: number; y: number; scale: number };
  centre: [number, number];
  refs: EyeRefs;
}) {
  const span = FACE_BOX + 30;
  return (
    <figure className="compare-face">
      <svg
        viewBox={`-15 -15 ${span} ${span}`}
        width={160}
        height={160}
        role="img"
        aria-label={label}
      >
        <path d={ringPath(ringAtYaw(BODY_YAWS, PEBBLE.rings, 0))} fill={COLOR_HEX.sky} />
        <g
          transform={`translate(${anchor.x} ${anchor.y}) scale(${anchor.scale}) translate(${-centre[0]} ${-centre[1]})`}
        >
          <path ref={refs[0]} fill={EYE_COLOR} />
          <path ref={refs[1]} fill={EYE_COLOR} />
        </g>
      </svg>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

const ORIGINAL = originalExpressions();
const ORIGINAL_RINGS: Ring[][] = ORIGINAL.length ? ORIGINAL_SEQUENCE.map((i) => ORIGINAL[i]!) : [];
const BOTROOM_RINGS: Ring[][] = BOTROOM_SEQUENCE.map((e) => EYES.pill[e]);

export function MorphCompare() {
  const o0 = useRef<SVGPathElement>(null);
  const o1 = useRef<SVGPathElement>(null);
  const b0 = useRef<SVGPathElement>(null);
  const b1 = useRef<SVGPathElement>(null);
  useSpringMorph(ORIGINAL_RINGS, o0, o1);
  useSpringMorph(BOTROOM_RINGS, b0, b1);

  return (
    <div className="compare">
      {ORIGINAL.length ? (
        <Face
          label="Original (gist-derived, not shipped)"
          anchor={ORIGINAL_ANCHOR}
          centre={ORIGINAL_FACE_CENTRE}
          refs={[o0, o1]}
        />
      ) : (
        <p className="note">
          The OpenMausBot reference clone is missing, so the original eyes can't be shown.
        </p>
      )}
      <Face
        label="Botroom (generated)"
        anchor={PEBBLE.anchor}
        centre={FACE_CENTRE}
        refs={[b0, b1]}
      />
    </div>
  );
}
