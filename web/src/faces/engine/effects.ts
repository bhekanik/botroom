// Adapted from milind-soni/OpenMausBot src/components/CursorAvatar.tsx @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)
import type { EngineState } from './BotFaceEngine';
import { FACE_BOX } from './eyes';
import { GLYPH_EASE_MS } from './motion';

const TAU = Math.PI * 2;

const hash01 = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const CONFETTI_COLORS = [
  '#F472B6',
  '#C084FC',
  '#818CF8',
  '#38BDF8',
  '#34D399',
  '#FACC15',
  '#FB7185',
];

export interface ConfettiSpec {
  count: number;
  period: number;
  life: number;
  origin: number;
  spread: number;
}
export interface TrailSpec {
  count: number;
  period: number;
  radius: number;
}
export interface GlyphSpec {
  markup: string;
  period: number;
  hold: number;
}
export interface StateEffects {
  confetti?: ConfettiSpec;
  trails?: TrailSpec;
  glyph?: GlyphSpec;
}

const GLYPH_BANG =
  '<path fill="{{PAINT}}" d="M99 58 Q99 43 114.3 43 Q129.6 43 129.6 58 L123 150 Q122 161 114.3 161 Q106.6 161 105.6 150 Z"/>' +
  '<circle fill="{{PAINT}}" cx="114.3" cy="188" r="15"/>';

const GLYPH_QUERY =
  '<path fill="none" stroke="{{PAINT}}" stroke-width="19" stroke-linecap="round" ' +
  'd="M88 76 A27 27 0 1 1 114.3 112 L114.3 132"/>' +
  '<circle fill="{{PAINT}}" cx="114.3" cy="170" r="13"/>';

export const EFFECTS: Partial<Record<EngineState, StateEffects>> = {
  celebrate: { confetti: { count: 16, period: 1500, life: 1300, origin: 74, spread: 54 } },
  excited: { confetti: { count: 9, period: 2000, life: 1100, origin: 72, spread: 44 } },
  laughing: { confetti: { count: 7, period: 2400, life: 1000, origin: 70, spread: 38 } },

  orbit: { trails: { count: 3, period: 2600, radius: 128 } },
  radar: { trails: { count: 2, period: 2000, radius: 132 } },
  progress: { trails: { count: 3, period: 1800, radius: 124 } },
  uploading: { trails: { count: 2, period: 1700, radius: 122 } },
  sending: { trails: { count: 2, period: 1500, radius: 120 } },
  receiving: { trails: { count: 2, period: 1500, radius: 120 } },

  alerting: { glyph: { markup: GLYPH_BANG, period: 2600, hold: 1100 } },
  notifying: { glyph: { markup: GLYPH_BANG, period: 4200, hold: 900 } },
  confused: { glyph: { markup: GLYPH_QUERY, period: 5200, hold: 1200 } },
};

const SVG_NS = 'http://www.w3.org/2000/svg';

function poolPaths(layer: SVGGElement, count: number): SVGPathElement[] {
  while (layer.childNodes.length > count) layer.removeChild(layer.lastChild!);
  while (layer.childNodes.length < count) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('fill', 'none');
    layer.appendChild(path);
  }
  return Array.from(layer.querySelectorAll<SVGPathElement>(':scope > path'));
}

function drawConfetti(
  layer: SVGGElement,
  spec: ConfettiSpec,
  elapsed: number,
  strength: number,
  cx: number,
  cy: number,
) {
  const paths = poolPaths(layer, spec.count);
  for (let i = 0; i < spec.count; i++) {
    const path = paths[i]!;
    const seedA = hash01(i + 1);
    const seedB = hash01(i + 41);
    const seedC = hash01(i + 91);
    const t = ((elapsed + seedC * spec.period) % spec.period) / spec.life;
    if (t > 1) {
      path.setAttribute('opacity', '0');
      continue;
    }
    const angle = seedA * TAU;
    const travel = spec.spread * (0.45 + seedB * 0.55) * (1 - (1 - t) * (1 - t));
    const distance = (spec.origin + travel) * strength;
    const gravity = 34 * strength * t * t;
    const x = cx + Math.cos(angle) * distance;
    const y = cy + Math.sin(angle) * distance + gravity;
    const length = 11 + seedB * 12;
    const spin = angle + (seedC - 0.5) * 5 * t;
    const ex = x + Math.cos(spin) * length;
    const ey = y + Math.sin(spin) * length;
    const bend = (seedA - 0.5) * length * 0.7;
    const mx = (x + ex) / 2 - Math.sin(spin) * bend;
    const my = (y + ey) / 2 + Math.cos(spin) * bend;
    path.setAttribute(
      'd',
      `M${x.toFixed(1)} ${y.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    );
    path.setAttribute('stroke', CONFETTI_COLORS[i % CONFETTI_COLORS.length]!);
    path.setAttribute('stroke-width', (4 + seedB * 2.4).toFixed(1));
    path.setAttribute('opacity', (t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88).toFixed(3));
  }
}

function drawTrails(
  layer: SVGGElement,
  spec: TrailSpec,
  elapsed: number,
  strength: number,
  cx: number,
  cy: number,
  paint: string,
) {
  const paths = poolPaths(layer, spec.count);
  const SAMPLES = 12;
  for (let i = 0; i < spec.count; i++) {
    const path = paths[i]!;
    const seedA = hash01(i + 3);
    const seedB = hash01(i + 29);
    const direction = i % 2 === 0 ? 1 : -1;
    const period = spec.period * (0.8 + seedA * 0.5);
    const radius = spec.radius * strength * (0.78 + seedB * 0.4);
    const start = direction * (elapsed / period) * TAU + seedA * TAU;
    const span = 0.85 + seedB * 0.7;
    let d = '';
    for (let s = 0; s <= SAMPLES; s++) {
      const k = s / SAMPLES;
      const angle = start + span * k;
      const r = radius * (1 + Math.sin(k * Math.PI) * 0.14);
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r * 0.78;
      d += (s === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1);
    }
    path.setAttribute('d', d);
    path.setAttribute('stroke', paint);
    path.setAttribute('stroke-width', (5 + seedA * 3).toFixed(1));
    path.setAttribute('opacity', '0.55');
  }
}

export function glyphAmount(spec: GlyphSpec, elapsed: number): number {
  const position = elapsed % spec.period;
  const start = spec.period - spec.hold;
  if (position < start) return 0;
  const into = position - start;
  const remaining = spec.hold - into;
  return Math.max(0, Math.min(1, Math.min(into, remaining) / GLYPH_EASE_MS));
}

export interface EffectFrame {
  trails: SVGGElement | null;
  confetti: SVGGElement | null;
  glyph: SVGGElement | null;
  bodyContent: SVGGElement | null;
  state: EngineState;
  elapsed: number;
  strength: number;
  paint: string;
  showEffects: boolean;
  showGlyphs: boolean;
}

export function updateEffects(frame: EffectFrame) {
  const spec = EFFECTS[frame.state];
  const centre = FACE_BOX / 2;
  const strength = frame.strength;

  if (frame.trails) {
    if (spec?.trails && frame.showEffects && strength > 0) {
      drawTrails(frame.trails, spec.trails, frame.elapsed, strength, centre, centre, frame.paint);
    } else if (frame.trails.childNodes.length) {
      frame.trails.replaceChildren();
    }
  }

  if (frame.confetti) {
    if (spec?.confetti && frame.showEffects && strength > 0) {
      drawConfetti(frame.confetti, spec.confetti, frame.elapsed, strength, centre, centre);
    } else if (frame.confetti.childNodes.length) {
      frame.confetti.replaceChildren();
    }
  }

  if (frame.glyph && frame.bodyContent) {
    if (spec?.glyph && frame.showGlyphs) {
      const amount = glyphAmount(spec.glyph, frame.elapsed);
      const markup = spec.glyph.markup.replace(/\{\{PAINT\}\}/g, frame.paint);
      if (frame.glyph.getAttribute('data-glyph') !== markup) {
        frame.glyph.setAttribute('data-glyph', markup);
        frame.glyph.innerHTML = markup;
      }
      frame.glyph.style.opacity = String(amount);
      const scale = 0.72 + 0.28 * amount;
      frame.glyph.setAttribute(
        'transform',
        `translate(${centre} ${centre}) scale(${scale.toFixed(3)}) translate(${-centre} ${-centre})`,
      );
      frame.bodyContent.style.opacity = String(1 - amount);
    } else {
      if (frame.glyph.getAttribute('data-glyph')) {
        frame.glyph.removeAttribute('data-glyph');
        frame.glyph.replaceChildren();
      }
      frame.glyph.style.opacity = '0';
      frame.bodyContent.style.opacity = '1';
    }
  }
}
