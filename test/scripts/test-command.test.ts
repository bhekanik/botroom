import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, type ExecFileException } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const command = fileURLToPath(new URL('../../scripts/test.ts', import.meta.url));

test('the test command selects the requested file and returns its failure to the caller', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-test-command-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'test'));
  await writeFile(join(directory, 'package.json'), '{"type":"module"}\n');
  const passing = join(directory, 'test', 'passing.test.ts');
  const failing = join(directory, 'test', 'failing.test.ts');
  await writeFile(
    passing,
    "import test from 'node:test';\ntest('controlled success', () => {});\n",
  );
  await writeFile(
    failing,
    "import test from 'node:test';\ntest('controlled failure', () => { throw new Error('expected fixture failure'); });\n",
  );
  const options = { cwd: directory, timeout: 20_000 };
  await exec(process.execPath, [command, passing], options);
  await assert.rejects(
    exec(process.execPath, [command, failing], options),
    (error: ExecFileException) => typeof error.code === 'number' && error.code !== 0,
  );
});
