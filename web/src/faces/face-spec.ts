import { z } from '../lib/zod-config.ts';

export const BODIES = [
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
] as const;
export const COLORS = [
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
] as const;
export const EYE_STYLES = ['pill', 'round', 'slit'] as const;

export type BodyId = (typeof BODIES)[number];
export type ColorId = (typeof COLORS)[number];
export type EyeStyle = (typeof EYE_STYLES)[number];

export const COLOR_HEX: Record<ColorId, string> = {
  ivory: '#F4F4F2',
  graphite: '#7A7A80',
  red: '#E14E5E',
  tangerine: '#DD7230',
  amber: '#E39B36',
  green: '#38A969',
  teal: '#5DB8A3',
  sky: '#5B7FF0',
  indigo: '#716EE4',
  violet: '#A161E1',
  magenta: '#D9549A',
};
export const COLOR_HEX_LIGHT: Record<ColorId, string> = {
  ...COLOR_HEX,
  tangerine: '#D06A2A',
  amber: '#B97212',
  teal: '#3E8F7B',
  green: '#2F9158',
};

export const IVORY_EDGE = 'rgba(30,22,14,0.16)';

export type FaceTheme = 'dark' | 'light';

export const LIGHT_COLORS: ReadonlySet<ColorId> = new Set(['ivory', 'amber']);
export const EYE_COLOR = '#1A1510';

export const FaceSchema = z.object({
  v: z.literal(1),
  body: z.enum(BODIES),
  color: z.enum(COLORS),
  eyes: z.enum(EYE_STYLES),
  eyeScale: z.number().min(0.8).max(1.25).default(1),
});
export type FaceSpec = z.infer<typeof FaceSchema>;

export function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function seededFace(botId: string): FaceSpec {
  const h = fnv1a(botId);
  return {
    v: 1,
    body: BODIES[h % BODIES.length]!,
    color: COLORS[(h >>> 8) % COLORS.length]!,
    eyes: 'pill',
    eyeScale: 1,
  };
}

export function seededFaces(botIds: readonly string[]): Map<string, FaceSpec> {
  const out = new Map<string, FaceSpec>();
  let previous: ColorId | null = null;
  for (const id of botIds) {
    const face = seededFace(id);
    if (face.color === previous)
      face.color = COLORS[(COLORS.indexOf(face.color) + 1) % COLORS.length]!;
    out.set(id, face);
    previous = face.color;
  }
  return out;
}
