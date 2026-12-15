export const BODIES = Object.freeze([
  'blob',
  'pebble',
  'squircle',
  'capsule',
  'drop',
  'shield',
  'hexagon',
  'diamond',
  'star',
  'cloud',
  'heart',
  'clover',
] as const);
export const COLORS = Object.freeze([
  'ivory',
  'graphite',
  'red',
  'tangerine',
  'amber',
  'green',
  'teal',
  'sky',
  'indigo',
  'violet',
  'magenta',
] as const);
export const EYE_STYLES = Object.freeze(['pill', 'round', 'slit'] as const);
const FIELDS = ['v', 'body', 'color', 'eyes', 'eyeScale'];

export type FaceBody = (typeof BODIES)[number];
export type FaceColor = (typeof COLORS)[number];
export type EyeStyle = (typeof EYE_STYLES)[number];
export type Face = { v: 1; body: FaceBody; color: FaceColor; eyes: EyeStyle; eyeScale: number };
export type FaceInput = {
  v?: unknown;
  body?: unknown;
  color?: unknown;
  eyes?: unknown;
  eyeScale?: unknown;
};
export type ResolvedFace = { face: Face; faceCustom: boolean };

export function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function seededFace(botId: string): Face {
  const h = fnv1a(botId);
  return {
    v: 1,
    body: BODIES[h % BODIES.length]!,
    color: COLORS[(h >>> 8) % COLORS.length]!,
    eyes: 'pill',
    eyeScale: 1,
  };
}

export function validateFace(value: FaceInput | null | undefined): Face {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    throw new Error('A face must be an object.');
  if (Object.keys(value).some((key) => !FIELDS.includes(key)))
    throw new Error('Unsupported face fields.');
  if (value.v !== 1) throw new Error('Unsupported face version.');
  if (!BODIES.includes(value.body as FaceBody))
    throw new Error('Choose one of the offered bodies.');
  if (!COLORS.includes(value.color as FaceColor))
    throw new Error('Choose one of the offered colours.');
  if (!EYE_STYLES.includes(value.eyes as EyeStyle))
    throw new Error('Choose one of the offered eye styles.');
  const eyeScale = value.eyeScale === undefined ? 1 : value.eyeScale;
  if (
    typeof eyeScale !== 'number' ||
    !Number.isFinite(eyeScale) ||
    eyeScale < 0.8 ||
    eyeScale > 1.25
  )
    throw new Error('Eye size must be between 0.8 and 1.25.');
  return {
    v: 1,
    body: value.body as FaceBody,
    color: value.color as FaceColor,
    eyes: value.eyes as EyeStyle,
    eyeScale,
  };
}

export function resolveFace(botId: string, stored: string | null | undefined): ResolvedFace {
  if (stored) {
    try {
      return { face: validateFace(JSON.parse(stored)), faceCustom: true };
    } catch {}
  }
  return { face: seededFace(botId), faceCustom: false };
}
