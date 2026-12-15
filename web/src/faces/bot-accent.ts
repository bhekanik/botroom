import type { CSSProperties } from 'react';
import { COLOR_HEX, COLOR_HEX_LIGHT, type ColorId } from '@/faces/face-spec';
import { bubbleColors, textOn } from '@/lib';

export type CssVars = CSSProperties & Record<`--${string}`, string>;

export function botAccentVars(color: ColorId): CssVars {
  const hex = COLOR_HEX[color];
  const light = bubbleColors(COLOR_HEX_LIGHT[color], 'light', color),
    dark = bubbleColors(hex, 'dark', color);
  return {
    '--bot': hex,
    '--bot-foreground': textOn(hex),
    '--bubble-light': light.background,
    '--bubble-light-fg': light.foreground,
    '--bubble-light-ring': light.border ? `inset 0 0 0 1px ${light.border}` : 'none',
    '--bubble-dark': dark.background,
    '--bubble-dark-fg': dark.foreground,
    '--bubble-dark-ring': dark.border ? `inset 0 0 0 1px ${dark.border}` : 'none',
  };
}
