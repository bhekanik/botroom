export type BotroomIconVariant = 'app' | 'fullbleed' | 'macos' | 'maskable';
export type BotroomIconMode = 'default' | 'dark' | 'tinted';

export type ModePalette = {
  bgTop: string;
  bgMid: string;
  bgBot: string;
  archTop: string;
  archMid: string;
  archBot: string;
  lampInner: string;
  lampOuter: string;
  coolAura: string;
  archRimHi: string;
  archRimLo: string;
  threshMid: string;
  bodyHi: string;
  bodyMid: string;
  bodyLo: string;
  bodyRim: string;
  chinBounce: string;
  eyeTop: string;
  eyeBot: string;
  eyeGlint: string;
  eyeLowerRim: string;
  tileRimTop: string;
  tileRimBot: string;
};

export const BOTROOM_ICON_PALETTES: Record<BotroomIconMode, ModePalette> = {
  default: {
    bgTop: '#34353B',
    bgMid: '#18191D',
    bgBot: '#0D0E11',
    archTop: '#292D44',
    archMid: '#151828',
    archBot: '#0A0C14',
    lampInner: 'rgba(252,226,184,0.28)',
    lampOuter: 'rgba(246,196,132,0)',
    coolAura: 'rgba(118,152,255,0.25)',
    archRimHi: 'rgba(255,240,214,0.36)',
    archRimLo: 'rgba(147,159,248,0.09)',
    threshMid: 'rgba(250,216,162,0.58)',
    bodyHi: '#98BBFF',
    bodyMid: '#6488F5',
    bodyLo: '#405AD2',
    bodyRim: 'rgba(242,247,255,0.84)',
    chinBounce: 'rgba(255,218,166,0.26)',
    eyeTop: '#100F18',
    eyeBot: '#1C1A28',
    eyeGlint: 'rgba(245,248,255,0.26)',
    eyeLowerRim: 'rgba(182,208,255,0.26)',
    tileRimTop: 'rgba(255,252,246,0.44)',
    tileRimBot: 'rgba(255,255,255,0.13)',
  },
  dark: {
    bgTop: '#191C27',
    bgMid: '#0F1119',
    bgBot: '#07080D',
    archTop: '#222A4A',
    archMid: '#12172B',
    archBot: '#080A14',
    lampInner: 'rgba(155,180,255,0.30)',
    lampOuter: 'rgba(91,127,240,0)',
    coolAura: 'rgba(116,148,255,0.24)',
    archRimHi: 'rgba(182,202,255,0.38)',
    archRimLo: 'rgba(91,127,240,0.09)',
    threshMid: 'rgba(164,188,255,0.58)',
    bodyHi: '#94B6FF',
    bodyMid: '#5B7FF0',
    bodyLo: '#3750C6',
    bodyRim: 'rgba(228,238,255,0.82)',
    chinBounce: 'rgba(162,188,255,0.26)',
    eyeTop: '#0D0E17',
    eyeBot: '#1B1A29',
    eyeGlint: 'rgba(232,242,255,0.28)',
    eyeLowerRim: 'rgba(176,204,255,0.26)',
    tileRimTop: 'rgba(182,202,255,0.34)',
    tileRimBot: 'rgba(91,127,240,0.10)',
  },
  tinted: {
    bgTop: '#1C1D22',
    bgMid: '#121317',
    bgBot: '#090A0D',
    archTop: '#2E3039',
    archMid: '#17181E',
    archBot: '#0B0C10',
    lampInner: 'rgba(255,255,255,0.22)',
    lampOuter: 'rgba(255,255,255,0)',
    coolAura: 'rgba(255,255,255,0.10)',
    archRimHi: 'rgba(255,255,255,0.34)',
    archRimLo: 'rgba(255,255,255,0.06)',
    threshMid: 'rgba(255,255,255,0.48)',
    bodyHi: '#F7F8FA',
    bodyMid: '#C8CCD5',
    bodyLo: '#818796',
    bodyRim: 'rgba(255,255,255,0.85)',
    chinBounce: 'rgba(255,255,255,0.18)',
    eyeTop: '#0E0F13',
    eyeBot: '#1A1C23',
    eyeGlint: 'rgba(255,255,255,0.28)',
    eyeLowerRim: 'rgba(255,255,255,0.22)',
    tileRimTop: 'rgba(255,255,255,0.30)',
    tileRimBot: 'rgba(255,255,255,0.06)',
  },
};

function superellipsePath(inset: number, size: number, exponent = 4.9, steps = 128): string {
  const radius = size / 2;
  const center = inset + radius;
  const power = 2 / exponent;
  const points: string[] = [];
  for (let index = 0; index < steps; index++) {
    const theta = (2 * Math.PI * index) / steps;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const x = center + radius * Math.sign(cos) * Math.abs(cos) ** power;
    const y = center + radius * Math.sign(sin) * Math.abs(sin) ** power;
    points.push(`${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return `M ${points.join(' L ')} Z`;
}

export const SQUIRCLE_FULL = superellipsePath(0, 1024);
export const SQUIRCLE_INSET = superellipsePath(6, 1012);
export const ARCH_PATH =
  'M 140 462 A 372 372 0 0 1 884 462 L 884 842 Q 884 886 840 886 L 184 886 Q 140 886 140 842 Z';
export const COLLEAGUE_PATH =
  'M 512 244 C 648 244, 766 314, 796 464 C 824 604, 764 756, 622 790 C 580 800, 546 803, 512 803 C 478 803, 444 800, 402 790 C 260 756, 200 604, 228 464 C 258 314, 376 244, 512 244 Z';
export const MAC_TRANSFORM = 'translate(100, 94) scale(0.8046875)';
export const MASKABLE_TRANSFORM = 'translate(512, 512) scale(0.78) translate(-512, -512)';
