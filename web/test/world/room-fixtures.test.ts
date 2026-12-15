import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { roomRuns } from '../../scripts/world/native/room-runs';
import { finite } from '../../scripts/world/native/room-snapshot';
import {
  behaviourFixtures,
  bubbleFixtures,
  layoutFixtures,
  orderFixtures,
  skyFixtures,
  visibleFixtures,
} from '../../scripts/world/native/room-tables';

const FIXTURES = join(
  __dirname,
  '../../../apple/Packages/BotroomKit/Tests/BotroomRoomTests/Fixtures',
);

const outputs = {
  'layouts.json': layoutFixtures,
  'sky.json': skyFixtures,
  'steps.json': roomRuns,
  'bubbles.json': bubbleFixtures,
  'visible.json': visibleFixtures,
  'behaviour.json': behaviourFixtures,
  'order.json': orderFixtures,
};

function staleness(name: string, written: string, built: string): string {
  let at = 0;
  while (at < written.length && at < built.length && written[at] === built[at]) at += 1;
  const around = (text: string) => JSON.stringify(text.slice(Math.max(0, at - 80), at + 80));
  return [
    `${name} is stale from character ${at}. Run \`npm run room:fixtures\` from the repository root and commit the fixtures.`,
    `committed:  ${around(written)}`,
    `engine now: ${around(built)}`,
  ].join('\n');
}

const RELATIVE = 1e-9;

function sameData(written: unknown, built: unknown): boolean {
  if (typeof written === 'number' && typeof built === 'number')
    return (
      written === built ||
      Math.abs(written - built) <= RELATIVE * Math.max(Math.abs(written), Math.abs(built))
    );
  if (Array.isArray(written) && Array.isArray(built))
    return written.length === built.length && written.every((item, i) => sameData(item, built[i]));
  if (written && built && typeof written === 'object' && typeof built === 'object') {
    const keys = Object.keys(written);
    return (
      keys.length === Object.keys(built).length &&
      keys.every((key) => key in built && sameData(written[key as never], built[key as never]))
    );
  }
  return written === built;
}

describe('the Swift room port reads fixtures made from this engine', () => {
  for (const [name, build] of Object.entries(outputs)) {
    it(`${name} is what npm run room:fixtures writes now`, () => {
      const written = readFileSync(join(FIXTURES, name), 'utf8');
      const built = JSON.stringify(build(), finite) + '\n';
      if (built !== written && !sameData(JSON.parse(written), JSON.parse(built)))
        expect.fail(staleness(name, written, built));
    }, 60_000);
  }
});
