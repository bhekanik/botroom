import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { hookFixture as fixture, root } from './hook-fixture.ts';

test('the installed pre-push hook blocks a failed check and permits a passing check', async (t) => {
  const f = await fixture(t);
  const remote = join(f.directory, '.git', 'remote');
  await f.run('git', ['init', '--bare', '--quiet', remote]);
  await f.git('remote', 'add', 'origin', remote);
  const ref = 'HEAD:refs/heads/main';
  await assert.rejects(f.git('push', 'origin', ref));
  const config = JSON.parse(await f.read('package.json'));
  config.scripts.check = 'node -e "process.exit(0)"';
  await f.write('package.json', JSON.stringify(config));
  await f.git('push', 'origin', ref);
  assert.equal(
    (await f.run('git', ['--git-dir', remote, 'rev-parse', 'main'])).stdout,
    await f.git('rev-parse', 'HEAD'),
  );
});

test('a commit formats supported staged paths and preserves excluded and unsupported files', async (t) => {
  const f = await fixture(t);
  const excluded = 'export const invalid = ;\n';
  const unsupported = 'this is not a shell program\n';
  await f.write('source with spaces.ts', 'export const sample={value:1}\n');
  await f.write('contracts/generated/untouched.ts', excluded);
  await f.write('notes.sh', unsupported);
  await f.git('add', '.');
  await f.git('commit', '--quiet', '-m', 'test: format staged source');
  assert.equal(
    await f.git('show', 'HEAD:source with spaces.ts'),
    'export const sample = { value: 1 };\n',
  );
  assert.equal(await f.read('contracts/generated/untouched.ts'), excluded);
  assert.equal(await f.read('notes.sh'), unsupported);
  assert.equal(await f.git('status', '--porcelain'), '');
});

test('a partially staged commit formats its index version without committing unstaged edits', async (t) => {
  const f = await fixture(t);
  const original = [
    'export const staged = 1;',
    ...Array.from({ length: 10 }, (_, i) => `export const keep${i} = ${i};`),
    'export const unstaged = 1;',
    '',
  ].join('\n');
  await f.write('partial.ts', original);
  await f.git('add', 'partial.ts');
  await f.git('commit', '--quiet', '-m', 'test: add partial fixture');
  const staged = (await f.read('partial.ts')).replace(
    'export const staged = 1;',
    'export const staged={value:2}',
  );
  await f.write('partial.ts', staged);
  await f.git('add', 'partial.ts');
  await f.write(
    'partial.ts',
    staged.replace('export const unstaged = 1;', 'export const unstaged = 9;'),
  );
  await f.git('commit', '--quiet', '-m', 'test: keep unstaged edit separate');
  const committed = await f.git('show', 'HEAD:partial.ts');
  assert.match(committed, /^export const staged = \{ value: 2 \};/);
  assert.match(committed, /export const unstaged = 1;/);
  assert.match(await f.read('partial.ts'), /export const unstaged = 9;/);
  assert.equal(await f.git('diff', '--cached'), '');
  assert.equal(await f.git('stash', 'list'), '');
});

test('a formatting or lint error stops the commit and restores staged content', async (t) => {
  const f = await fixture(t);
  await f.write('valid.ts', 'export const value={answer:42}\n');
  await f.write('broken.ts', 'export const broken = ;\n');
  await f.git('add', 'valid.ts', 'broken.ts');
  const head = await f.git('rev-parse', 'HEAD');
  const staged = await f.git('diff', '--cached');
  await assert.rejects(f.git('commit', '--quiet', '-m', 'test: refuse invalid source'));
  assert.equal(await f.git('rev-parse', 'HEAD'), head);
  assert.equal(await f.git('diff', '--cached'), staged);
  assert.equal(await f.read('valid.ts'), 'export const value={answer:42}\n');
  assert.equal(await f.git('stash', 'list'), '');
  await f.write('broken.ts', 'export const broken={answer:1,answer:2}\n');
  await f.run(join(root, 'node_modules/.bin/oxfmt'), ['--threads=5', 'broken.ts']);
  await f.git('add', 'broken.ts');
  const lintStaged = await f.git('diff', '--cached');
  await assert.rejects(f.git('commit', '--quiet', '-m', 'test: refuse duplicate keys'));
  assert.equal(await f.git('rev-parse', 'HEAD'), head);
  assert.equal(await f.git('diff', '--cached'), lintStaged);
  assert.equal(await f.git('stash', 'list'), '');
});

test('docs-only and deletion-only commits do not format unrelated unstaged source', async (t) => {
  const f = await fixture(t);
  await f.write('untouched.ts', 'export const untouched = 1;\n');
  await f.write('removed.ts', 'export const removed = 1;\n');
  await f.git('add', '.');
  await f.git('commit', '--quiet', '-m', 'test: add deletion fixture');
  const unstaged = 'export const untouched={value:9}\n';
  await f.write('untouched.ts', unstaged);
  await f.write('README.md', 'An excluded documentation update.\n');
  await f.git('add', 'README.md');
  await f.git('commit', '--quiet', '-m', 'test: commit documentation only');
  assert.equal(await f.read('untouched.ts'), unstaged);
  await f.git('rm', 'removed.ts');
  await f.git('commit', '--quiet', '-m', 'test: commit deletion only');
  assert.equal(await f.read('untouched.ts'), unstaged);
  assert.equal(await f.git('diff', '--cached'), '');
});
