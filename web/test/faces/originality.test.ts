import { readFileSync } from 'node:fs';
import path from 'node:path';

import { EYE_STYLES } from '../../src/faces/face-spec';
import { EXPRESSIONS, EYES, type Ring } from '../../src/faces/engine/eyes';
import { REST_GAZE, projectRing } from '../../src/faces/engine/sphere';

const REF = process.env.OPENMAUSBOT_REF;
const ORIGINAL = REF ? path.resolve(REF, 'src/components/cursor-face-data.ts') : '';

const TOLERANCE = 3;

const PAIR_TOLERANCE = 1;

function decode(text: string): Ring[] {
  const start = text.indexOf('const ENCODED');
  const block = text.slice(start, text.indexOf('\n]', start));
  return [...block.matchAll(/"([^"]+)"/g)].flatMap((m) =>
    m[1]!
      .split('|')
      .map((ring) =>
        ring.split(' ').map((pair) => pair.split(',').map(Number) as [number, number]),
      ),
  );
}

const centred = (ring: Ring): Ring => {
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  return ring.map(([x, y]) => [x - cx, y - cy]);
};

function distance(a: Ring, b: Ring): number {
  if (a.length !== b.length) return Infinity;
  const n = a.length;
  let best = Infinity;
  for (const order of [b, [...b].reverse()]) {
    for (let shift = 0; shift < n; shift++) {
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const p = a[i]!;
        const q = order[(i + shift) % n]!;
        sum += Math.hypot(p[0] - q[0], p[1] - q[1]);
        if (sum / n >= best && Number.isFinite(best)) break;
      }
      best = Math.min(best, sum / n);
    }
  }
  return best;
}

const ours: { name: string; ring: Ring }[] = EYE_STYLES.flatMap((style) =>
  EXPRESSIONS.flatMap((expression) =>
    EYES[style][expression].flatMap((ring, eye) => [
      { name: `${style}/${expression}/${eye} flat`, ring },
      { name: `${style}/${expression}/${eye} projected`, ring: projectRing(ring, REST_GAZE).ring },
    ]),
  ),
);

describe.skipIf(!REF)('originality against the original eye data', () => {
  const originals = REF ? decode(readFileSync(ORIGINAL, 'utf8')) : [];

  beforeAll(() => {
    expect(originals).toHaveLength(50);
    for (const ring of originals) expect(ring).toHaveLength(48);
  });

  const closest = (measure: (ours: Ring, original: Ring) => number) => {
    let best = { value: Infinity, pair: '' };
    for (const { name, ring } of ours) {
      for (const [i, original] of originals.entries()) {
        const d = measure(ring, original);
        if (d < best.value) best = { value: d, pair: `${name} vs original ring ${i}` };
      }
    }
    return best;
  };

  it(`no Botroom ring is within ${TOLERANCE} units of an original ring in place`, () => {
    const best = closest(distance);
    console.info(
      `in place: closest pair ${best.pair}, mean distance ${best.value.toFixed(2)} units`,
    );
    expect(best.value).toBeGreaterThan(TOLERANCE);
  }, 30_000);

  it(`no Botroom eye pair is a translated copy of an original expression (within ${PAIR_TOLERANCE} unit)`, () => {
    const originalPairs = Array.from(
      { length: originals.length / 2 },
      (_, i) => [originals[2 * i]!, originals[2 * i + 1]!] as const,
    );
    const centredPair = (a: Ring, b: Ring): [Ring, Ring] => {
      const all = [...a, ...b];
      const cx = all.reduce((s, p) => s + p[0], 0) / all.length;
      const cy = all.reduce((s, p) => s + p[1], 0) / all.length;
      const shift = (r: Ring): Ring => r.map(([x, y]) => [x - cx, y - cy]);
      return [shift(a), shift(b)];
    };
    let best = { value: Infinity, pair: '' };
    for (const style of EYE_STYLES) {
      for (const expression of EXPRESSIONS) {
        for (const [label, pair] of [
          ['flat', EYES[style][expression]],
          ['projected', EYES[style][expression].map((r) => projectRing(r, REST_GAZE).ring)],
        ] as const) {
          const [l, r] = centredPair(pair[0]!, pair[1]!);
          for (const [i, [a, b]] of originalPairs.entries()) {
            const [oa, ob] = centredPair(a, b);
            const d =
              Math.min(distance(l, oa) + distance(r, ob), distance(l, ob) + distance(r, oa)) / 2;
            if (d < best.value)
              best = {
                value: d,
                pair: `${style}/${expression} ${label} vs original expression ${i}`,
              };
          }
        }
      }
    }
    const single = closest((a, b) => distance(centred(a), centred(b)));
    console.info(`pairs: closest ${best.pair}, mean distance ${best.value.toFixed(2)} units`);
    console.info(
      `single rings, for the record: closest ${single.pair}, ${single.value.toFixed(2)} units`,
    );
    expect(best.value).toBeGreaterThan(PAIR_TOLERANCE);
  }, 30_000);
});
