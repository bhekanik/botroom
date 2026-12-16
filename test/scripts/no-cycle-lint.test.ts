import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const oxlint = join(root, 'node_modules/.bin/oxlint');
const FALLBACK_CONFIG = JSON.stringify({
  plugins: ['typescript', 'import'],
  categories: { correctness: 'off' },
  rules: {
    'import/no-cycle': 'error',
    'import/no-self-import': 'error',
  },
});

async function fixture(t: TestContext, files: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-no-cycle-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sourceConfig = join(root, '.oxlintrc.json');
  const targetConfig = join(dir, '.oxlintrc.json');
  if (existsSync(sourceConfig)) await copyFile(sourceConfig, targetConfig);
  else await writeFile(targetConfig, FALLBACK_CONFIG);
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  return dir;
}

async function lint(cwd: string, files: string[]) {
  try {
    const result = await exec(oxlint, ['--threads=2', ...files], { cwd });
    return { code: 0, output: `${result.stdout}${result.stderr}` };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string };
    return { code: failed.code ?? 1, output: `${failed.stdout ?? ''}${failed.stderr ?? ''}` };
  }
}

test('import/no-cycle rejects direct, transitive, and web alias cycles', async (t) => {
  const dir = await fixture(t, {
    'direct-a.ts': "import { b } from './direct-b.ts';\nexport const a = b + 1;\n",
    'direct-b.ts': "import { a } from './direct-a.ts';\nexport const b = a + 1;\n",
    'chain-a.ts': "import { b } from './chain-b.ts';\nexport const a = b + 1;\n",
    'chain-b.ts': "import { c } from './chain-c.ts';\nexport const b = c + 1;\n",
    'chain-c.ts': "import { a } from './chain-a.ts';\nexport const c = a + 1;\n",
    'web/tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
    'web/src/alpha/one.ts': "import { two } from '@/beta/two';\nexport const one = two + 1;\n",
    'web/src/beta/two.ts': "import { one } from '@/alpha/one';\nexport const two = one + 1;\n",
  });

  for (const entry of ['direct-a.ts', 'chain-a.ts', 'web/src/alpha/one.ts']) {
    const result = await lint(dir, [entry]);
    assert.notEqual(result.code, 0, `expected cycle error for ${entry}`);
    assert.match(result.output, /import\(no-cycle\)/, result.output);
  }
});

test('import/no-cycle permits acyclic modules and type-only back-references', async (t) => {
  const dir = await fixture(t, {
    'leaf.ts': 'export const leaf = 1;\n',
    'mid.ts': "import { leaf } from './leaf.ts';\nexport const mid = leaf + 1;\n",
    'top.ts': "import { mid } from './mid.ts';\nexport const top = mid + 1;\n",
    'owner.ts':
      "import { helper } from './helper.ts';\nexport type Owner = { value: number };\nexport const run = (owner: Owner) => helper(owner);\n",
    'helper.ts':
      "import type { Owner } from './owner.ts';\nexport const helper = (owner: Owner) => owner.value;\n",
  });

  const result = await lint(dir, ['leaf.ts', 'mid.ts', 'top.ts', 'owner.ts', 'helper.ts']);
  assert.equal(result.code, 0, result.output);
});
