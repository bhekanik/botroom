import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { MAX_LINES } from '../../scripts/check-layers.ts';
import { measureWeb, webLayerProblems } from '../../scripts/check-web-layers.ts';

async function tree(t: TestContext, files: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-web-layers-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  return dir;
}
const none = { upward: [], oversize: [] };

test('a web import fails when it points upward or leaves web/src/ for the backend; tests are not read', async (t) => {
  const dir = await tree(t, {
    'web/src/main.tsx': "import { Shell } from './app/Shell';\nimport './index.css';\n",
    'web/src/app/Shell.tsx':
      "import { Row } from '@/chat/Row';\nimport { api } from '@/data/api';\n",
    'web/src/chat/Row.tsx':
      "import type { Shape } from '../../../contracts/chat.ts';\nimport { api } from '@/data/api';\nimport { useShell } from '@/app/Shell';\n",
    'web/src/chat/Row.test.tsx': "import { Shell } from '@/app/Shell';\n",
    'web/src/data/api.ts':
      "import type { Row } from '@/chat/Row';\nimport { label } from '../../../server/trust/labels.ts';\nimport { z } from '@/zod-config';\n",
    'web/src/zod-config.ts': '',
    'web/src/index.css': '',
    'contracts/chat.ts': '',
    'server/trust/labels.ts': '',
  });
  const found = measureWeb(dir);
  assert.deepEqual(found.upward, [
    'web/src/chat/Row.tsx -> web/src/app/Shell.tsx',
    'web/src/data/api.ts -> server/trust/labels.ts',
    'web/src/data/api.ts -> web/src/chat/Row.tsx',
    'web/src/data/api.ts -> web/src/zod-config.ts',
  ]);
  assert.deepEqual(found.loops, [['web/src/app/Shell.tsx', 'web/src/chat/Row.tsx']]);
  assert.ok(
    webLayerProblems(found, none).some((problem) =>
      problem.startsWith('files import each other in a loop: web/src/app/Shell.tsx'),
    ),
  );
});

test('once a web folder has an index.ts, another folder imports the folder; a long .tsx file fails', async (t) => {
  const dir = await tree(t, {
    'web/src/data/index.ts': "export { api } from './api';\n",
    'web/src/data/api.ts': '',
    'web/src/data/dates.ts': "import { api } from './api';\n",
    'web/src/chat/Row.tsx':
      "import { api } from '@/data';\nimport { age } from '@/data/dates';\nimport { cn } from '@/lib/utils';\n",
    'web/src/lib/utils.ts': '',
    'web/src/chat/Long.tsx': 'x;\n'.repeat(MAX_LINES + 1),
  });
  const problems = webLayerProblems(measureWeb(dir), none);
  assert.equal(problems.length, 2, problems.join('\n'));
  assert.match(
    problems[0]!,
    /^web\/src\/chat\/Row\.tsx imports web\/src\/data\/dates\.ts; import web\/src\/data\/index\.ts instead/,
  );
  assert.match(problems[1]!, /^web\/src\/chat\/Long\.tsx has 501 lines/);
});
