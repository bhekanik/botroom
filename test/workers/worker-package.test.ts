import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

test('an installed worker imports with ws alone, without coordinator dependencies', (t) => {
  const root = fileURLToPath(new URL('../../', import.meta.url)),
    dir = mkdtempSync(join(tmpdir(), 'botroom-worker-package-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const copied = new Set<string>();
  const copy = (file: string) => {
    if (copied.has(file)) return;
    copied.add(file);
    const source = readFileSync(file, 'utf8'),
      destination = join(dir, relative(root, file));
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, source);
    for (const match of source.matchAll(/\bfrom\s*['"]([^'"\n]+)['"]/g))
      if (match[1]!.startsWith('.')) copy(resolve(dirname(file), match[1]!));
  };
  copy(join(root, 'workers/agent.mjs'));
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}\n');
  mkdirSync(join(dir, 'node_modules'));
  symlinkSync(
    dirname(createRequire(import.meta.url).resolve('ws/package.json')),
    join(dir, 'node_modules/ws'),
  );
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "await import('./workers/agent.mjs'); console.log('worker imported')",
    ],
    {
      cwd: dir,
      encoding: 'utf8',
      timeout: 10_000,
      env: { PATH: process.env.PATH },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'worker imported');
});
