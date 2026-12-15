import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  boundaryProblems,
  layoutProblems,
  violationsIn,
} from '../../scripts/check-module-boundaries.ts';

test('a web file that imports a server module, a contract that imports one, and an application that imports http each fail; a fixed import must leave the baseline', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-boundaries-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = {
    'web/src/a.ts':
      "import { runtime } from '../../runtime.mjs';\nimport { ok } from '@/data/state';\nimport { shape } from '../../contracts/schemas/chat.ts';\n",
    'contracts/x.ts':
      "import { z } from 'zod';\nimport { store } from '../server/store/store.mjs';\n",
    'server/application/y.ts':
      "import { app } from '../http/app.ts';\nimport { createServer } from 'node:http';\n",
    'server/http/z.ts':
      "import { chat } from '../application/chats.ts';\nimport type { Principal } from '../access/index.ts';\nimport { vault } from '../vault/vault.mjs';\n",
  };
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  const found = violationsIn(dir);
  assert.deepEqual(found.map((v) => `${v.file}: ${v.specifier}`).sort(), [
    'contracts/x.ts: ../server/store/store.mjs',
    'server/application/y.ts: ../http/app.ts',
    'server/application/y.ts: node:http',
    'server/http/z.ts: ../vault/vault.mjs',
    'web/src/a.ts: ../../contracts/schemas/chat.ts',
    'web/src/a.ts: ../../runtime.mjs',
  ]);
  assert.equal(boundaryProblems(found, new Set()).length, 6, 'with no baseline every one is new');
  const key = (v: (typeof found)[number]) => `${v.file} -> ${v.specifier} [${v.rule}]`;
  assert.deepEqual(boundaryProblems(found, new Set(found.map(key))), []);
  assert.match(
    boundaryProblems(
      found,
      new Set([
        ...found.map(key),
        'web/src/gone.ts -> ../../server.mjs [web/src imports no server module]',
      ]),
    )[0]!,
    /fixed, so remove it/,
  );
});

test('server modules use registered layers and public entries without reading architecture Markdown', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-layout-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = {
    'server.mjs': '',
    'server/index.ts': '',
    'package.json': '{}',
    'README.md': '',
    'server/work/work-items.ts': '',
    'server/work/index.ts': '',
    'server/store/store.ts': '',
    'helpers.mjs': '',
    'server/misc/x.mjs': '',
    'server/contracts/index.ts': '',
    'server/loose.mjs': '',
    'server/index.mjs': '',
  };
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  const problems = layoutProblems(dir);
  assert.equal(problems.length, 6, problems.join('\n'));
  assert.match(problems[0]!, /^helpers\.mjs is a backend module at the repository root/);
  assert.ok(problems.includes('server/store/ needs an index.ts as its public entry point.'));
  assert.ok(problems.some((p) => p.startsWith('server/misc/ has no layer')));
  assert.ok(problems.some((p) => p.startsWith('server/contracts/ has no layer')));
  assert.ok(problems.some((p) => p.startsWith('server/loose.mjs sits outside a module folder')));
  assert.ok(problems.some((p) => p.startsWith('server/index.mjs sits outside a module folder')));
});
