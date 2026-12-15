import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { eyesFixtures, frameFixtures, motionFixtures, performanceFixtures } from './face-trace';
import { bodiesData, paletteData, restPoseFixtures, seedFixtures, serialize } from './native-data';

const KIT = join(dirname(fileURLToPath(import.meta.url)), '../../../../apple/Packages/BotroomKit');
const RESOURCES = join(KIT, 'Sources/BotroomFaces/Resources');
const FIXTURES = join(KIT, 'Tests/BotroomFacesTests/Fixtures');

const outputs: Record<string, Record<string, () => unknown>> = {
  export: {
    [join(RESOURCES, 'bodies.json')]: bodiesData,
    [join(RESOURCES, 'palette.json')]: paletteData,
  },
  fixtures: {
    [join(FIXTURES, 'rest-pose.json')]: restPoseFixtures,
    [join(FIXTURES, 'seed.json')]: seedFixtures,
    [join(FIXTURES, 'eyes.json')]: eyesFixtures,
    [join(FIXTURES, 'motion.json')]: motionFixtures,
    [join(FIXTURES, 'frames.json')]: frameFixtures,
    [join(FIXTURES, 'performance.json')]: performanceFixtures,
  },
};

const job = outputs[process.argv[2] ?? ''];
if (!job) {
  console.error('usage: write.ts export|fixtures');
  process.exit(2);
}
for (const [path, build] of Object.entries(job)) {
  mkdirSync(dirname(path), { recursive: true });
  const text = serialize(build());
  writeFileSync(path, text);
  console.log(`wrote ${path} (${(text.length / 1024).toFixed(1)} KB)`);
}
