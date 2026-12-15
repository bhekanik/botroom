import { BODY_RING_POINTS, BODY_SHAPES, BODY_YAWS } from '../../../src/faces/engine/bodies';
import { ringCubics } from '../../../src/faces/engine/body-path';
import {
  applyAffine,
  restPose,
  stillTransforms,
  type Affine,
} from '../../../src/faces/engine/face-frame';
import {
  BODIES,
  COLORS,
  COLOR_HEX,
  COLOR_HEX_LIGHT,
  EYE_COLOR,
  EYE_STYLES,
  IVORY_EDGE,
  LIGHT_COLORS,
  fnv1a,
  seededFace,
  seededFaces,
} from '../../../src/faces/face-spec';
import { bubbleColors, mulberry32 } from '@/lib';

export function bodiesData() {
  return {
    yaws: [...BODY_YAWS],
    ringPoints: BODY_RING_POINTS,
    bodies: BODIES.map((id) => {
      const b = BODY_SHAPES[id];
      return {
        id: b.id,
        name: b.name,
        axis: b.axis,
        anchor: b.anchor,
        head: b.head,
        rings: b.rings,
      };
    }),
  };
}

export function paletteData() {
  return {
    colors: COLORS.map((id) => {
      const darkBubble = bubbleColors(COLOR_HEX[id], 'dark', id);
      const lightBubble = bubbleColors(COLOR_HEX_LIGHT[id], 'light', id);
      return {
        id,
        dark: COLOR_HEX[id],
        light: COLOR_HEX_LIGHT[id],
        bubbleDark: darkBubble.background,
        bubbleDarkForeground: darkBubble.foreground,
        bubbleDarkBorder: darkBubble.border,
        bubbleLight: lightBubble.background,
        bubbleLightForeground: lightBubble.foreground,
        bubbleLightBorder: lightBubble.border,
      };
    }),
    eye: EYE_COLOR,
    ivoryEdge: IVORY_EDGE,
    lightColors: COLORS.filter((id) => LIGHT_COLORS.has(id)),
  };
}

export const FIXTURE_SIZE = 96;
export const FIXTURE_EYE_SCALES = [0.8, 1, 1.25] as const;

const flatten = (points: readonly (readonly [number, number])[]) =>
  points.flatMap((p) => [p[0], p[1]]);
const transform = (m: Affine, points: readonly (readonly [number, number])[]) =>
  points.map((p) => applyAffine(m, p[0], p[1]));

export function restPoseFixtures() {
  const bodies = BODIES.map((id) => {
    const body = BODY_SHAPES[id];
    const { body: bodyMatrix } = stillTransforms(body, FIXTURE_SIZE);
    const pose = restPose(body, 'pill', 1);
    const ring: [number, number][] = [];
    for (let i = 0; i < pose.silhouette.length; i += 2)
      ring.push([pose.silhouette[i]!, pose.silhouette[i + 1]!]);
    const cubics = ringCubics(pose.silhouette);
    return {
      id,
      yaw: pose.orientation.yaw,
      ring: flatten(transform(bodyMatrix, ring)),
      start: applyAffine(bodyMatrix, cubics.start[0], cubics.start[1]),
      segments: cubics.segments.map((s) => [
        ...applyAffine(bodyMatrix, s[0], s[1]),
        ...applyAffine(bodyMatrix, s[2], s[3]),
        ...applyAffine(bodyMatrix, s[4], s[5]),
      ]),
    };
  });
  const eyes = BODIES.flatMap((id) =>
    EYE_STYLES.flatMap((style) =>
      FIXTURE_EYE_SCALES.map((eyeScale) => {
        const body = BODY_SHAPES[id];
        const { eyes: eyeMatrix } = stillTransforms(body, FIXTURE_SIZE);
        const pose = restPose(body, style, eyeScale);
        return {
          body: id,
          style,
          eyeScale,
          rings: pose.eyes.map((eye) => flatten(transform(eyeMatrix, eye.ring))),
          z: pose.eyes.map((eye) => eye.z),
        };
      }),
    ),
  );
  return { size: FIXTURE_SIZE, bodies, eyes };
}

const FIXED_IDS = [
  '',
  'a',
  'b',
  'your first bot',
  'Émile',
  'Zoë',
  '🤖',
  'bot 🤖 two',
  'ü',
  'ß',
  'naïve café',
  '日本語のボット',
  'Research',
  'research',
  ' research',
  'Inbox helper',
  'a'.repeat(64),
  'bot-0001',
];

export function sampleBotIds(): string[] {
  const rand = mulberry32(1);
  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(rand() * 16).toString(16)).join('');
  const uuids = Array.from(
    { length: 50 - FIXED_IDS.length },
    () => `${hex(8)}-${hex(4)}-4${hex(3)}-${'89ab'[Math.floor(rand() * 4)]}${hex(3)}-${hex(12)}`,
  );
  return [...FIXED_IDS, ...uuids];
}

export function seedFixtures() {
  const ids = sampleBotIds();
  const roster = ids.slice(18, 30);
  const nudged = seededFaces(roster);
  return {
    ids: ids.map((id) => {
      const face = seededFace(id);
      return { id, hash: fnv1a(id), body: face.body, color: face.color };
    }),
    roster: roster.map((id) => ({ id, body: nudged.get(id)!.body, color: nudged.get(id)!.color })),
  };
}

export function serialize(value: unknown): string {
  return (
    JSON.stringify(value, null, 2).replace(
      /\[\s+(-?[\d.e+-]+(?:,\s+-?[\d.e+-]+)*)\s+\]/g,
      (_, inner: string) => `[${inner.replace(/,\s+/g, ',')}]`,
    ) + '\n'
  );
}
