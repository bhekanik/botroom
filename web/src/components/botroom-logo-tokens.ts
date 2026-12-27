export type BotroomIconVariant = 'app' | 'fullbleed' | 'macos' | 'maskable';
export type BotroomIconMode = 'default' | 'dark' | 'tinted';

export const BOTROOM_ICON_PALETTES = {
  default: {
    tile: ['#73CBFF', '#366BFF', '#3121D5'],
    face: ['#FFFFFF', '#F4FAFF', '#B7DAFF'],
    fold: ['#81B9FF', '#3862DB'],
    eye: '#101953',
  },
  dark: {
    tile: ['#283869', '#101632', '#060718'],
    face: ['#BBF4FF', '#65BBFF', '#5365FF'],
    fold: ['#496CFF', '#2521AC'],
    eye: '#070D32',
  },
  tinted: {
    tile: ['#464646', '#222222', '#080808'],
    face: ['#FFFFFF', '#F6F6F6', '#C6C6C6'],
    fold: ['#ADADAD', '#666666'],
    eye: '#101010',
  },
} as const;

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
export const MAC_TRANSFORM = 'translate(100, 94) scale(0.8046875)';
export const MASKABLE_TRANSFORM = 'translate(512, 512) scale(0.78) translate(-512, -512)';
