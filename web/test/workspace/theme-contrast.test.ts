import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import destructiveCss from '@/destructive.css?raw';
import { contrast, fromOklch } from '@/lib/contrast';

const indexCss = readFileSync(join(import.meta.dirname, '../../src/index.css'), 'utf8');

function tokens(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.:]/g, (c) => `\\${c}`);
  const block = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name!, value!.trim()]),
  );
}

function hex(value: string): string {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  const oklch = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/.exec(value);
  const converted = oklch && fromOklch({ l: +oklch[1]!, c: +oklch[2]!, h: +oklch[3]! });
  if (!converted) throw new Error(`not a solid colour: ${value}`);
  return converted;
}

const THEMES = {
  light: { ...tokens(indexCss, ':root'), ...tokens(destructiveCss, ':root') },
  dark: { ...tokens(indexCss, '.dark'), ...tokens(destructiveCss, '.dark') },
};
const SURFACES = ['background', 'card', 'popover', 'sidebar', 'muted', 'accent', 'sidebar-accent'];
const TEXT = ['foreground', 'muted-foreground', 'info', 'destructive', 'tok-comment'];
const PAIRS: [string, string][] = [
  ['primary-foreground', 'primary'],
  ['selection-foreground', 'selection'],
];

for (const [theme, set] of Object.entries(THEMES)) {
  const color = (name: string) => {
    let value = set[`--${name}`];
    while (value?.startsWith('var(')) value = set[value.slice(4, -1)];
    if (!value) throw new Error(`--${name} is missing in ${theme}`);
    return hex(value);
  };

  test(`every text token reaches WCAG AA on every surface in ${theme}`, () => {
    for (const text of TEXT)
      for (const surface of SURFACES)
        expect(
          contrast(color(text), color(surface)),
          `${text} on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
    for (const [text, surface] of PAIRS)
      expect(contrast(color(text), color(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(
        4.5,
      );
  });

  test(`a control boundary reaches 3:1 on every surface in ${theme}`, () => {
    for (const surface of SURFACES)
      expect(
        contrast(color('input'), color(surface)),
        `input on ${surface}`,
      ).toBeGreaterThanOrEqual(3);
  });

  test(`the chrome carries no hue in ${theme}`, () => {
    for (const name of [
      ...SURFACES,
      'foreground',
      'muted-foreground',
      'border',
      'input',
      'primary',
    ]) {
      const [r, g, b] = [1, 3, 5].map((i) => color(name).slice(i, i + 2));
      expect(r === g && g === b, `--${name} is ${color(name)}`).toBe(true);
    }
  });
}
