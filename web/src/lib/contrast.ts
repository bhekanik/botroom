import destructiveCss from '@/destructive.css?raw';

function channels(hex: string): [number, number, number] {
  const n = hex.replace('#', '');
  const channel = (i: number) => parseInt(n.slice(i, i + 2), 16);
  return [channel(0), channel(2), channel(4)];
}
const linear = (value: number) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
const INK = '#0F0F0F';
export const WHITE = '#FAFAFA';
export const AA = 4.5;
export const BUBBLE_WCAG = 5.4;
export const BUBBLE_APCA = 75;
export const BUBBLE_QUOTE_ALPHA = 0.9;
export function textOn(background: string): string {
  return contrast(background, WHITE) >= contrast(background, INK) ? WHITE : INK;
}

function blend(foreground: string, background: string, alpha: number): string {
  const f = channels(foreground);
  const b = channels(background);
  return `#${f
    .map((value, i) =>
      Math.round(value * alpha + b[i]! * (1 - alpha))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`.toUpperCase();
}

function apcaLuminance(hex: string): number {
  const [r, g, b] = channels(hex);
  const y =
    0.2126729 * (r / 255) ** 2.4 + 0.7151522 * (g / 255) ** 2.4 + 0.072175 * (b / 255) ** 2.4;
  return y < 0.022 ? y + (0.022 - y) ** 1.414 : y;
}

export function apca(textHex: string, backgroundHex: string): number {
  const yt = apcaLuminance(textHex);
  const yb = apcaLuminance(backgroundHex);
  if (yb > yt) {
    const sapc = (yb ** 0.56 - yt ** 0.57) * 1.14;
    return sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
  }
  const sapc = (yb ** 0.65 - yt ** 0.62) * 1.14;
  return sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
}

function fitChroma(l: number, c: number, h: number): string | null {
  for (let cc = c; cc >= 0; cc -= 0.002) {
    const candidate = fromOklch({ l, c: cc, h });
    if (candidate) return candidate;
  }
  return fromOklch({ l, c: 0, h });
}

function passesBubbleReadability(background: string, foreground: string): boolean {
  const quoted = blend(foreground, background, BUBBLE_QUOTE_ALPHA);
  return (
    contrast(background, foreground) >= BUBBLE_WCAG &&
    Math.abs(apca(foreground, background)) >= BUBBLE_APCA &&
    contrast(background, quoted) >= AA &&
    Math.abs(apca(quoted, background)) >= 65
  );
}

const HUE_TARGETS: Record<string, number> = {
  magenta: 336,
  sky: 258,
};

export type BubbleColors = { background: string; foreground: string; border: string | null };
export function bubbleColors(hex: string, theme: 'light' | 'dark', colorId?: string): BubbleColors {
  if (colorId === 'ivory') {
    return {
      background: theme === 'dark' ? '#E8E6E0' : '#ECEAE4',
      foreground: INK,
      border: theme === 'light' ? '#8E8B84' : null,
    };
  }
  if (colorId === 'amber') {
    const source = toOklch(hex);
    for (let l = Math.max(source.l, 0.78); l <= 0.9; l += 0.004) {
      const background = fitChroma(l, 0.135, 74);
      if (background && passesBubbleReadability(background, INK)) {
        return {
          background,
          foreground: INK,
          border: theme === 'light' ? '#9A6500' : null,
        };
      }
    }
  }
  hex = awayFromDestructive(hex, DESTRUCTIVE_HUE[theme]);
  let color = toOklch(hex);
  const targetHue = colorId ? HUE_TARGETS[colorId] : undefined;
  if (targetHue !== undefined) {
    const shifted = fitChroma(color.l, color.c, targetHue);
    if (shifted) {
      hex = shifted;
      color = toOklch(shifted);
    }
  }
  if (passesBubbleReadability(hex, WHITE)) {
    return { background: hex.toUpperCase(), foreground: WHITE, border: null };
  }
  if (passesBubbleReadability(hex, INK)) {
    return { background: hex.toUpperCase(), foreground: INK, border: null };
  }
  for (let step = 1; step <= 120; step++) {
    const l = Math.max(0.2, color.l - step * 0.004);
    const background = fitChroma(l, color.c, color.h);
    if (background && passesBubbleReadability(background, WHITE)) {
      return { background, foreground: WHITE, border: null };
    }
  }
  return { background: '#0A0A0A', foreground: WHITE, border: null };
}

export type Oklch = { l: number; c: number; h: number };
function toOklch(hex: string): Oklch {
  const [r, g, b] = channels(hex).map(linear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    c: Math.hypot(a, bb),
    h: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360,
  };
}
export function fromOklch({ l, c, h }: Oklch): string | null {
  const a = c * Math.cos((h * Math.PI) / 180),
    b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  if (rgb.some((v) => v < -1e-4 || v > 1 + 1e-4)) return null;
  return `#${rgb
    .map((v) => {
      const x = Math.min(1, Math.max(0, v));
      return Math.round((x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055) * 255)
        .toString(16)
        .padStart(2, '0');
    })
    .join('')}`.toUpperCase();
}
function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function tokenHue(selector: string): number {
  const block =
    new RegExp(`${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(destructiveCss)?.[1] ?? '';
  const hue = /--destructive:\s*oklch\([\d.]+\s+[\d.]+\s+([\d.]+)\)/.exec(block)?.[1];
  return hue === undefined ? 25 : Number(hue);
}
const DESTRUCTIVE_HUE = { light: tokenHue(':root'), dark: tokenHue('.dark') } as const;
export const DESTRUCTIVE_BAND = 20;
const BAND_MARGIN = 1.5;
const GREY = 0.04;

function awayFromDestructive(hex: string, destructiveHue: number): string {
  const color = toOklch(hex);
  if (color.c < GREY || hueDistance(color.h, destructiveHue) >= DESTRUCTIVE_BAND) return hex;
  const side = ((color.h - destructiveHue + 540) % 360) - 180 < 0 ? -1 : 1;
  const h = (destructiveHue + side * (DESTRUCTIVE_BAND + BAND_MARGIN) + 360) % 360;
  for (let c = color.c; c > 0; c -= 0.005) {
    const shifted = fromOklch({ l: color.l, c, h });
    if (shifted) return shifted;
  }
  return hex;
}
