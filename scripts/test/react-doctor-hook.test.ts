import assert from 'node:assert/strict';
import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { hookFixture, root } from './hook-fixture.ts';
import { commit, keyedByIndex, rejectsWith } from './react-doctor-fixture.ts';

const timerWithoutCleanup = `import { useEffect } from 'react';

export function Ticker({ tick }: { tick: () => void }) {
  useEffect(() => {
    setInterval(tick, 1000);
  }, [tick]);
  return null;
}
`;

const label = (text: string) => `export function Label(){return <p>${text}</p>}\n`;
const formattedLabel = (text: string) => `export function Label() {
  return <p>${text}</p>;
}
`;

test('a staged React warning or error stops the commit and a clean file commits', async (t) => {
  const f = await hookFixture(t);
  for (const [path, source, rule] of [
    ['web/src/Rows.tsx', keyedByIndex('Rows'), 'no-array-index-as-key'],
    ['web/test/Rows.test.tsx', keyedByIndex('Rows'), 'no-array-index-as-key'],
    ['web/src/Ticker.tsx', timerWithoutCleanup, 'effect-needs-cleanup'],
  ] as const) {
    await f.write(path, source);
    await f.git('add', path);
    const staged = await f.git('diff', '--cached');
    await rejectsWith(f, rule);
    assert.equal(await f.git('diff', '--cached'), staged);
    await f.git('rm', '--quiet', '--force', path);
  }
  await f.write('web/src/Label.tsx', label('ready'));
  await f.git('add', 'web/src/Label.tsx');
  await commit(f);
  assert.equal(await f.git('show', 'HEAD:web/src/Label.tsx'), formattedLabel('ready'));
  assert.equal(await f.git('status', '--porcelain'), '');
});

test('React Doctor judges the staged version of partially staged source and config', async (t) => {
  const f = await hookFixture(t);
  const gap = Array.from({ length: 10 }, (_, i) => `export const keep${i} = ${i};\n`).join('');
  const clean = "export const rows = ['a'];\n";
  const base = `export function First() {\n  return null;\n}\n${gap}${clean}`;
  await f.write('web/src/mixed.tsx', base);
  await f.git('add', 'web/src/mixed.tsx');
  await commit(f);

  const staged = base.replace('return null;', 'return <p>first</p>;');
  await f.write('web/src/mixed.tsx', staged);
  await f.git('add', 'web/src/mixed.tsx');
  const unstaged = `${staged}${keyedByIndex('Later')}`;
  await f.write('web/src/mixed.tsx', unstaged);
  const manifest = await f.read('web/package.json');
  const stagedManifest = manifest.replace('"botroom-web"', '"botroom-web-staged"');
  await f.write('web/package.json', stagedManifest);
  await f.git('add', 'web/package.json');
  const unstagedManifest = stagedManifest.replace('"private": true', '"private": false');
  await f.write('web/package.json', unstagedManifest);
  await f.write('package.json', `${await f.read('package.json')}\n`);
  const rootManifest = await f.read('package.json');
  await commit(f);
  assert.equal(await f.git('show', 'HEAD:web/src/mixed.tsx'), staged);
  assert.equal(await f.git('show', 'HEAD:web/package.json'), stagedManifest);
  assert.equal(await f.read('web/src/mixed.tsx'), unstaged);
  assert.equal(await f.read('web/package.json'), unstagedManifest);
  assert.equal(await f.read('package.json'), rootManifest);
  assert.equal(await f.git('diff', '--cached'), '');
  assert.equal(await f.git('stash', 'list'), '');

  await f.git('add', 'web/src/mixed.tsx');
  const bad = await f.git('diff', '--cached');
  await f.write('web/src/mixed.tsx', staged);
  await rejectsWith(f, 'no-array-index-as-key');
  assert.equal(await f.git('diff', '--cached'), bad);
  assert.equal(await f.read('web/src/mixed.tsx'), staged);
  assert.equal(await f.read('web/package.json'), unstagedManifest);
});

test('a commit without web changes does not run React Doctor', async (t) => {
  const f = await hookFixture(t);
  const finding = keyedByIndex('Rows');
  await f.write('web/src/Rows.tsx', finding);
  await f.write('server.ts', 'export const server = 1;\n');
  await f.git('add', 'server.ts');
  await commit(f);
  assert.equal(await f.read('web/src/Rows.tsx'), finding);
});

test('the hook scans the committing linked worktree, including a path commit', async (t) => {
  const f = await hookFixture(t);
  await f.git('worktree', 'add', '--quiet', '-b', 'linked', '.git/linked');
  const linked = f.at(join(f.directory, '.git/linked'));
  await linked.run('npm', ['run', 'prepare']);
  await symlink(join(root, 'node_modules'), join(linked.directory, 'node_modules'), 'dir');
  await linked.write('web/src/Label.tsx', label('one'));
  await linked.git('add', 'web/src/Label.tsx');
  await commit(linked);
  assert.equal(await linked.git('show', 'HEAD:web/src/Label.tsx'), formattedLabel('one'));

  await linked.write('web/src/Label.tsx', keyedByIndex('Label'));
  await rejectsWith(linked, 'no-array-index-as-key', 'web/src/Label.tsx');
  await linked.write('web/src/Label.tsx', label('two'));
  await commit(linked, 'web/src/Label.tsx');
  assert.equal(await linked.git('show', 'HEAD:web/src/Label.tsx'), formattedLabel('two'));
  assert.equal(await linked.git('status', '--porcelain'), '');
});

test('doctor:web checks the checkout and blocks pre-push after a skipped commit hook', async (t) => {
  const f = await hookFixture(t);
  const remote = join(f.directory, '.git', 'remote');
  await f.run('git', ['init', '--bare', '--quiet', remote]);
  await f.git('remote', 'add', 'origin', remote);

  const config = JSON.parse(await f.read('package.json'));
  config.scripts.check = 'npm run doctor:web';
  await f.write('package.json', JSON.stringify(config));
  await f.write('web/src/Rows.tsx', keyedByIndex('Rows'));
  await f.git('add', 'package.json', 'web/src/Rows.tsx');
  await f.git('commit', '--quiet', '--no-verify', '-m', 'test: skip pre-commit');

  await assert.rejects(f.run('npm', ['run', 'doctor:web']), (error: unknown) => {
    const failure = error as { stderr?: string };
    assert.match(failure.stderr ?? '', /no-array-index-as-key/);
    return true;
  });
  await assert.rejects(f.git('push', 'origin', 'HEAD:refs/heads/main'));

  await f.write('web/src/Rows.tsx', formattedLabel('clean'));
  await f.git('add', 'web/src/Rows.tsx');
  await commit(f);
  const scan = await f.run('npm', ['run', 'doctor:web']);
  assert.match(scan.stdout, /React Doctor found no issues in the web tree\./);
  await f.git('push', 'origin', 'HEAD:refs/heads/main');
  assert.equal(
    (await f.run('git', ['--git-dir', remote, 'rev-parse', 'main'])).stdout,
    await f.git('rev-parse', 'HEAD'),
  );
});
