import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { layerProblems, measure, MAX_LINES } from '../../scripts/check-layers.ts';

async function tree(t: TestContext, files: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-layers-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  return dir;
}
const none = { upward: [], oversize: [], javascript: [] };

test('an import fails when it points upward, leaves workers/ for the coordinator, or reaches scripts/; a downward one passes', async (t) => {
  const dir = await tree(t, {
    'server/store/store.ts':
      "import type { Label } from '../vault/labels.ts';\nimport { owner } from '../access/accounts.ts';\n// import { x } from '../work/items.ts';\n",
    'server/vault/labels.ts': "import { Store } from '../store/store.ts';\n",
    'server/access/accounts.ts': '',
    'server/work/items.ts':
      "import { tables } from '../../scripts/admin/tables.ts';\nconst load = () => import('../runtime/compose.ts');\n",
    'server/runtime/compose.ts':
      "import { items } from '../work/items.ts';\nimport { shape } from '../../contracts/chat.ts';\n",
    'server/computers/host.ts':
      "import { name } from '../../workers/files.ts';\nimport { frame } from '../../workers/protocol/frames.ts';\n",
    'workers/files.ts':
      "import { frame } from './protocol/frames.ts';\nimport { label } from '../server/vault/labels.ts';\n",
    'workers/protocol/frames.ts': '',
    'scripts/admin/tables.ts': '',
    'contracts/chat.ts': '',
  });
  const found = measure(dir);
  assert.deepEqual(found.upward, [
    'server/computers/host.ts -> workers/files.ts',
    'server/store/store.ts -> server/vault/labels.ts',
    'server/work/items.ts -> scripts/admin/tables.ts',
    'server/work/items.ts -> server/runtime/compose.ts',
    'workers/files.ts -> server/vault/labels.ts',
  ]);
  assert.deepEqual(found.loops, [['server/runtime/compose.ts', 'server/work/items.ts']]);
  const listed = {
    ...none,
    upward: [...found.upward.slice(1), 'server/gone.ts -> server/store/store.ts'],
  };
  const problems = layerProblems({ ...found, loops: [] }, listed);
  assert.equal(problems.length, 2, problems.join('\n'));
  assert.match(
    problems[0]!,
    /^import points upward or into workers\/: server\/computers\/host\.ts -> workers\/files\.ts/,
  );
  assert.match(problems[1]!, /^fixed, so remove it from "upward".*server\/gone\.ts/);
});

test('once a folder has an index.ts, another folder must import that file', async (t) => {
  const dir = await tree(t, {
    'server/store/index.ts': "export { Store } from './store.ts';\n",
    'server/store/store.ts': '',
    'server/store/locks.ts': "import { Store } from './store.ts';\n",
    'server/vault/labels.ts':
      "import { Store } from '../store/index.ts';\nimport { lock } from '../store/locks.ts';\n",
    'server/vault/words.ts': '',
    'server/models/route.ts': "import { words } from '../vault/words.ts';\n",
    'contracts/index.ts': "export { Shape } from './schemas/chat.ts';\n",
    'contracts/schemas/chat.ts':
      "import type { Shape } from '../generated/api-types.generated.ts';\n",
    'server/http/app.ts':
      "import { Shape } from '../../contracts/index.ts';\nimport { Other } from '../../contracts/schemas/chat.ts';\n",
  });
  const problems = layerProblems(measure(dir), none);
  assert.equal(problems.length, 2, problems.join('\n'));
  assert.match(
    problems[0]!,
    /^server\/http\/app\.ts imports contracts\/schemas\/chat\.ts; import contracts\/index\.ts instead/,
  );
  assert.match(
    problems[1]!,
    /^server\/vault\/labels\.ts imports server\/store\/locks\.ts; import server\/store\/index\.ts instead/,
  );
});

test('a long file fails unless it is listed, a fixed one must leave the list, and server/ takes no new .mjs file', async (t) => {
  const lines = (count: number) => 'x;\n'.repeat(count);
  const dir = await tree(t, {
    'server/store/long.ts': lines(MAX_LINES + 1),
    'server/store/limit.ts': lines(MAX_LINES),
    'server/store/listed.ts': lines(900),
    'server/store/api.generated.ts': lines(2000),
    'server/store/old.mjs': '',
    'server/store/new.mjs': '',
    'workers/agent.mjs': '',
  });
  const found = measure(dir);
  assert.deepEqual(
    [...found.oversize],
    [
      ['server/store/listed.ts', 900],
      ['server/store/long.ts', MAX_LINES + 1],
    ],
  );
  const problems = layerProblems(found, {
    upward: [],
    oversize: ['server/store/listed.ts', 'server/store/split.ts'],
    javascript: ['server/store/old.mjs'],
  });
  assert.deepEqual(
    problems.map((p) => p.slice(0, 44)),
    [
      'new JavaScript file under server/: server/st',
      'server/store/long.ts has 501 lines; the limi',
      'fixed, so remove it from "oversize" in scrip',
    ],
  );
});
