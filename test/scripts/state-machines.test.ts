import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { TestContext } from 'node:test';
import { stateMachineProblems } from '../../scripts/check-state-machines.ts';
import { stateMachineRegistry } from '../../scripts/state-machines/registry.ts';
import { importClosure } from '../../scripts/state-machines/families.ts';

const exec = promisify(execFile),
  root = fileURLToPath(new URL('../../', import.meta.url));
type FamilyRow = {
  id: string;
  name: string;
  domain: string;
  mark: string;
  outcome: string;
  owner?: string;
  evidence?: string[];
};
const fileOf = (ref: string) => ref.split('#')[0]!;
const families: FamilyRow[] = JSON.parse(
  readFileSync(join(root, 'scripts/state-machines/families.json'), 'utf8'),
);
const definitions = stateMachineRegistry.map((entry) => fileOf(entry.descriptor.source));
function withLocalImports(file: string, seen = new Set<string>()) {
  if (seen.has(file) || !existsSync(join(root, file))) return seen;
  seen.add(file);
  for (const [, specifier] of readFileSync(join(root, file), 'utf8').matchAll(
    /\bfrom\s*['"](\.[^'"]+)['"]/g,
  ))
    withLocalImports(join(dirname(file), specifier!), seen);
  return seen;
}
const COPIED = [
  ...new Set([
    'scripts/check-state-machines.ts',
    'scripts/state-machines/registry.ts',
    'scripts/state-machines/writers-baseline.json',
    'scripts/state-machines/families.ts',
    'scripts/check-layers.ts',
    'scripts/check-web-layers.ts',
    'scripts/state-machines/families.json',
    'web/e2e/voice.spec.ts',
    'docs/state-machines/README.md',
    'docs/research/implicit-state-machines-2026-11-16.md',
    ...definitions.flatMap((file) => [...withLocalImports(file)]),
    ...stateMachineRegistry.flatMap(({ descriptor, importers }) =>
      [descriptor.owner, ...descriptor.invariants, ...importers].map(fileOf),
    ),
    ...families.flatMap((family) =>
      ([family.owner, ...(family.evidence ?? [])].filter(Boolean) as string[]).map(fileOf),
    ),
    ...families.flatMap((family) =>
      (family.evidence ?? [])
        .filter((file) => !file.endsWith('.swift'))
        .flatMap((file) => [...importClosure(root, file)]),
    ),
  ]),
];

async function copy(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-state-machines-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await Promise.all(
    COPIED.map(async (file) => {
      await mkdir(dirname(join(directory, file)), { recursive: true });
      await copyFile(join(root, file), join(directory, file));
    }),
  );
  await symlink(join(root, 'node_modules'), join(directory, 'node_modules'), 'dir');
  await symlink(join(root, 'web/node_modules'), join(directory, 'web/node_modules'), 'dir');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const node = (...args: string[]) => exec(process.execPath, args, { cwd: directory, env });
  const check = () => node('scripts/check-state-machines.ts');
  const path = (file: string) => join(directory, file);
  return { check, path };
}

test('the registered models, owners and catalog agree in this checkout', async () => {
  const { problems } = await stateMachineProblems(root);
  assert.deepEqual(problems, []);
});

test('the check rejects an import that bypasses a machine’s owner and a second writer of its state', async (t) => {
  const { check, path } = await copy(t);
  await check();

  await mkdir(path('application'), { recursive: true });
  const importLine = (names: string, from: string) => `import { ${names} } ${'from'} '${from}';\n`;
  await writeFile(
    path('application/bypass.mjs'),
    importLine('decideWorkItem', '../server/work/work-items.machine.ts'),
  );
  await assert.rejects(
    check(),
    /application\/bypass\.mjs:1 imports server\/work\/work-items\.machine\.ts, but only its owner server\/work\/work-items\.ts/,
  );
  await rm(path('application/bypass.mjs'));

  await writeFile(
    path('application/second-writer.mjs'),
    'export const close = db => db.prepare("UPDATE work_items SET status=\'done\' WHERE id=?");\n',
  );
  await assert.rejects(
    check(),
    /application\/second-writer\.mjs:1 writes work_items\.status outside its owner server\/work\/work-items\.ts/,
  );
  await writeFile(
    path('scripts/state-machines/writers-baseline.json'),
    JSON.stringify(['work-item application/second-writer.mjs work_items']),
  );
  await check();
  await rm(path('application/second-writer.mjs'));
  await assert.rejects(
    check(),
    /Writer baseline entry "work-item application\/second-writer\.mjs work_items" no longer matches a write/,
  );
  await writeFile(path('scripts/state-machines/writers-baseline.json'), '[]\n');
  await check();
});
