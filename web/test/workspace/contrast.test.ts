import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { COLORS, COLOR_HEX, COLOR_HEX_LIGHT } from '@/faces/face-spec';
import { apca, BUBBLE_APCA, BUBBLE_QUOTE_ALPHA, BUBBLE_WCAG, bubbleColors } from '@/lib/contrast';

function rgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`not a hex colour: ${hex}`);
  return [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
}
const linearChannel = (value: number) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map(linearChannel) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
function blend(fg: string, bg: string, alpha: number): string {
  const f = rgb(fg),
    b = rgb(bg);
  return `#${f
    .map((value, index) =>
      Math.round(value * alpha + b[index]! * (1 - alpha))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`.toUpperCase();
}
function oklab(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map(linearChannel) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

test('your bubbles clear WCAG, APCA, quoted text, 3:1 boundary, and pairwise distinctness', () => {
  for (const theme of ['light', 'dark'] as const) {
    const canvas = theme === 'dark' ? '#0A0A0A' : '#FAFAFA';
    const resolved: Array<{ color: string; background: string }> = [];
    for (const color of COLORS) {
      const { background, foreground, border } = bubbleColors(
        (theme === 'light' ? COLOR_HEX_LIGHT : COLOR_HEX)[color],
        theme,
        color,
      );
      resolved.push({ color, background });
      expect(ratio(background, foreground), `${color} in ${theme} WCAG`).toBeGreaterThanOrEqual(
        BUBBLE_WCAG,
      );
      expect(
        Math.abs(apca(foreground, background)),
        `${color} in ${theme} APCA`,
      ).toBeGreaterThanOrEqual(BUBBLE_APCA);
      const quoted = blend(foreground, background, BUBBLE_QUOTE_ALPHA);
      expect(ratio(background, quoted), `${color} in ${theme} quote WCAG`).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(
        Math.abs(apca(quoted, background)),
        `${color} in ${theme} quote APCA`,
      ).toBeGreaterThanOrEqual(65);
      expect(
        ratio(border ?? background, canvas),
        `${color} in ${theme} UI boundary`,
      ).toBeGreaterThanOrEqual(3);
    }
    for (let i = 0; i < resolved.length; i++) {
      for (let j = i + 1; j < resolved.length; j++) {
        const a = oklab(resolved[i]!.background);
        const b = oklab(resolved[j]!.background);
        const deltaE = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        expect(
          deltaE,
          `${resolved[i]!.color} vs ${resolved[j]!.color} in ${theme}`,
        ).toBeGreaterThanOrEqual(0.05);
      }
    }
  }
});

test('Apple face palette exports matching bubble colours and borders for every swatch', () => {
  const palettePath = join(
    dirname(fileURLToPath(import.meta.url)),
    '../../../apple/Packages/BotroomKit/Sources/BotroomFaces/Resources/palette.json',
  );
  const palette = JSON.parse(readFileSync(palettePath, 'utf8')) as {
    colors: Array<{
      id: (typeof COLORS)[number];
      bubbleDark: string;
      bubbleDarkForeground: string;
      bubbleDarkBorder: string | null;
      bubbleLight: string;
      bubbleLightForeground: string;
      bubbleLightBorder: string | null;
    }>;
  };
  expect(palette.colors.map((entry) => entry.id)).toEqual([...COLORS]);
  for (const entry of palette.colors) {
    const dark = bubbleColors(COLOR_HEX[entry.id], 'dark', entry.id);
    const light = bubbleColors(COLOR_HEX_LIGHT[entry.id], 'light', entry.id);
    expect(entry.bubbleDark, `${entry.id} dark bg`).toBe(dark.background);
    expect(entry.bubbleDarkForeground, `${entry.id} dark fg`).toBe(dark.foreground);
    expect(entry.bubbleDarkBorder, `${entry.id} dark border`).toBe(dark.border);
    expect(entry.bubbleLight, `${entry.id} light bg`).toBe(light.background);
    expect(entry.bubbleLightForeground, `${entry.id} light fg`).toBe(light.foreground);
    expect(entry.bubbleLightBorder, `${entry.id} light border`).toBe(light.border);
  }
});
