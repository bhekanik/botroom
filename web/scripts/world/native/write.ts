import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { roomRuns } from './room-runs';
import { finite } from './room-snapshot';
import {
  behaviourFixtures,
  bubbleFixtures,
  layoutFixtures,
  orderFixtures,
  skyFixtures,
  visibleFixtures,
} from './room-tables';

const KIT = join(dirname(fileURLToPath(import.meta.url)), '../../../../apple/Packages/BotroomKit');
const FIXTURES = join(KIT, 'Tests/BotroomRoomTests/Fixtures');

const outputs = {
  'layouts.json': layoutFixtures,
  'sky.json': skyFixtures,
  'steps.json': roomRuns,
  'bubbles.json': bubbleFixtures,
  'visible.json': visibleFixtures,
  'behaviour.json': behaviourFixtures,
  'order.json': orderFixtures,
};

mkdirSync(FIXTURES, { recursive: true });
for (const [name, build] of Object.entries(outputs)) {
  const path = join(FIXTURES, name);
  const text = JSON.stringify(build(), finite) + '\n';
  writeFileSync(path, text);
  console.log(`wrote ${path} (${(text.length / 1024).toFixed(1)} KB)`);
}
