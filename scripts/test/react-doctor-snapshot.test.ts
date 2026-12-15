import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { hookFixture } from './hook-fixture.ts';
import { commit, keyedByIndex, rejectsWith } from './react-doctor-fixture.ts';

type Repo = Awaited<ReturnType<typeof hookFixture>>;

const link = `export function Jump() {
  return <a href="#details">Details</a>;
}
`;
const target = `export function Details() {
  return <section id="details">Everything</section>;
}
`;
const renamed = target.replace('id="details"', 'id="more"');

async function linkedPage(t: Parameters<typeof hookFixture>[0]) {
  const f = await hookFixture(t);
  await f.write('web/src/Jump.tsx', link);
  await f.write('web/src/Details.tsx', target);
  await f.git('add', 'web');
  await commit(f);
  return f;
}

const state = async (f: Repo) => ({
  status: await f.git('status', '--porcelain=v1', '--untracked-files=all'),
  staged: await f.git('diff', '--cached', '--binary'),
  unstaged: await f.git('diff', '--binary'),
});

test('a change that breaks an unchanged web file stops the commit', async (t) => {
  const f = await linkedPage(t);
  await f.write('web/src/Details.tsx', renamed);
  await f.git('add', 'web/src/Details.tsx');
  const before = await state(f);
  await rejectsWith(f, 'anchor-target-exists');
  assert.deepEqual(await state(f), before);
});

test('removing a web file scans what remains, also when it moves out of web', async (t) => {
  const f = await linkedPage(t);
  await f.git('rm', '--quiet', 'web/src/Details.tsx');
  await rejectsWith(f, 'anchor-target-exists');
  await f.git('reset', '--quiet', '--hard');

  await f.write('notes/.keep', '');
  await f.git('mv', 'web/src/Details.tsx', 'notes/Details.tsx');
  await rejectsWith(f, 'anchor-target-exists');
  await f.git('reset', '--quiet', '--hard');

  await f.git('rm', '--quiet', 'web/src/Jump.tsx');
  await commit(f);
  assert.equal(await f.git('ls-files', 'web/src'), 'web/src/Details.tsx\n');
});

test('an ignored copy cannot repair a staged removal', async (t) => {
  const f = await linkedPage(t);
  await f.write('.gitignore', 'node_modules\nweb/src/Details.tsx\n');
  await f.git('add', '.gitignore');
  await f.git('rm', '--cached', '--quiet', 'web/src/Details.tsx');
  const before = await state(f);
  await rejectsWith(f, 'anchor-target-exists');
  assert.deepEqual(await state(f), before);
  assert.equal(await f.read('web/src/Details.tsx'), target);
});

test('the scan sees only the staged snapshot and puts every other edit back', async (t) => {
  const f = await linkedPage(t);
  await f.write('web/src/Gone.ts', 'export const gone = 1;\n');
  await f.write('web/src/Edited.ts', 'export const edited = 1;\n');
  await f.write('notes.txt', 'one\n');
  await f.git('add', '.');
  await commit(f);

  await f.write('web/src/Edited.ts', 'export const edited = 2;\n');
  await rm(join(f.directory, 'web/src/Gone.ts'));
  await f.write('notes.txt', 'two\n');
  await f.write('web/src/Untracked.tsx', keyedByIndex('Untracked'));
  const bytes = Buffer.from([0, 1, 2, 255]);
  await f.write('scratch/deep/untracked.bin', bytes);

  await f.write('web/src/Details.tsx', renamed);
  await f.git('add', 'web/src/Details.tsx');
  await f.write('web/src/Details.tsx', target);
  await f.write('web/src/Fix.tsx', target.replace('Details()', 'Fix()'));
  const blocked = await state(f);
  await rejectsWith(f, 'anchor-target-exists');
  assert.deepEqual(await state(f), blocked);
  assert.equal(await f.read('web/src/Details.tsx'), target);
  assert.equal(await f.read('web/src/Untracked.tsx'), keyedByIndex('Untracked'));

  await f.git('restore', '--staged', 'web/src/Details.tsx');
  await f.write('web/src/Label.ts', 'export const label = 1;\n');
  await f.git('add', 'web/src/Label.ts');
  const accepted = await state(f);
  await commit(f);
  assert.deepEqual(await state(f), {
    ...accepted,
    status: accepted.status.replace('A  web/src/Label.ts\n', ''),
    staged: '',
  });
  assert.equal(await f.read('web/src/Untracked.tsx'), keyedByIndex('Untracked'));
  assert.deepEqual(await readFile(join(f.directory, 'scratch/deep/untracked.bin')), bytes);
  assert.equal(await f.git('stash', 'list'), '');
});
