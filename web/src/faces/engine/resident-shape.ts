import type { BodyShape } from './bodies';
import { FACE_BOX } from './eyes';
import { DEFAULT_ROLL } from './face-frame';
import { VIEW_SPAN } from './motion';

export const PORTRAIT_SCALE = 0.82;

export function residentShape(body: BodyShape, rise: number, width: number): BodyShape {
  if (rise <= 0.06) return body;
  const floor = FACE_BOX + 15 + ((rise - 0.09) * VIEW_SPAN) / PORTRAIT_SCALE;
  const centre = FACE_BOX / 2;
  const radians = (-DEFAULT_ROLL * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const rings = body.rings.map((ring) => {
    const outline = ring.slice();
    const half = ring.length / 4;
    for (let i = 1; i < half; i++) {
      const angle = (i / half) * Math.PI;
      const depth = Math.sin(angle);
      const side = Math.cos(angle);
      const x = ring[2 * i]!;
      const y = ring[2 * i + 1]!;
      const dx = side * (64 + width * 91) * (1 + 0.38 * depth ** 2);
      const dy = depth * (floor - centre);
      const blend = depth ** 2 * (3 - 2 * depth);
      outline[2 * i] = x + (centre + dx * cos - dy * sin - x) * blend;
      outline[2 * i + 1] = y + (centre + dx * sin + dy * cos - y) * blend;
    }
    return outline;
  });
  return { ...body, rings };
}
