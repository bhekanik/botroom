import { fnv1a } from '@/faces';
import { mulberry32 } from '@/lib';

import type { Body, World } from '../../../src/world/world-state';

const STEP = 0x6d2b79f5;

const states = new WeakMap<() => number, () => number>();

function trackedFrom(start: number): () => number {
  let a = start >>> 0;
  const next = () => {
    a = (a + STEP) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  states.set(next, () => a);
  return next;
}

function adopt(body: Body) {
  if (states.has(body.rand)) return;
  const seed = fnv1a(body.id) >>> 0;
  const value = body.rand();
  const fresh = mulberry32(seed);
  for (let n = 1; n < 5_000_000; n++) {
    if (fresh() === value) {
      body.rand = trackedFrom((seed + Math.imul(n - 1, STEP)) >>> 0);
      return;
    }
  }
  throw new Error(`could not place the random state of ${body.id}`);
}

export function trackRandom(world: World) {
  for (const body of world.bodies.values()) adopt(body);
}

export function randomState(body: Body): number {
  adopt(body);
  const state = states.get(body.rand);
  if (!state) throw new Error(`no random state for ${body.id}`);
  return state();
}
