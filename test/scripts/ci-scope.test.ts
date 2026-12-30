import test from 'node:test';
import assert from 'node:assert/strict';
import { pullRequestScope, pushScope, type CheckRun } from '../../scripts/ci-scope.ts';

const passed: CheckRun = {
  name: 'Server tests',
  conclusion: 'success',
  app: { slug: 'github-actions' },
};

test('a pull request that changes only the apps, docs or website runs the tests that read them and builds no image', () => {
  assert.deepEqual(
    pullRequestScope([
      'apple/Botroom/App.swift',
      'docs/blueprint/31-decision-log.md',
      'site/index.html',
      'README.md',
    ]),
    { server: 'readers', image: false, linux: false },
  );
});

test('one file outside those folders runs both', () => {
  for (const file of ['server/policy/policy.ts', 'package-lock.json', 'Dockerfile', 'web/x.ts'])
    assert.deepEqual(
      pullRequestScope(['docs/a.md', file]),
      { server: 'all', image: true, linux: file.startsWith('web/') },
      file,
    );
});

test('tests, evals and operations run the server tests and leave the image alone', () => {
  assert.deepEqual(pullRequestScope(['test/work/a.test.ts', 'evals/a.ts', 'ops/release/run.ts']), {
    server: 'all',
    image: false,
    linux: false,
  });
  assert.equal(pullRequestScope(['test/support/replay.ts']).image, true);
});

test('a change to the Linux app builds that app and leaves the server tests and the image alone', () => {
  assert.deepEqual(pullRequestScope(['linux/src/main.ts', 'linux/package-lock.json']), {
    server: 'readers',
    image: false,
    linux: true,
  });
});

test('an empty change list runs everything', () => {
  assert.deepEqual(pullRequestScope([]), { server: 'all', image: true, linux: true });
});

test('main skips the server tests only when they passed on the same tree', () => {
  assert.equal(pushScope('tree-a', 'tree-a', [passed]).server, 'none');
  assert.equal(pushScope('tree-a', 'tree-b', [passed]).server, 'all');
  assert.equal(pushScope('tree-a', null, [passed]).server, 'all');
  assert.equal(pushScope('tree-a', 'tree-a', []).server, 'all');
  assert.equal(pushScope('tree-a', 'tree-a', [{ ...passed, conclusion: 'skipped' }]).server, 'all');
  assert.equal(pushScope('tree-a', 'tree-a', [{ ...passed, conclusion: null }]).server, 'all');
  assert.equal(
    pushScope('tree-a', 'tree-a', [{ ...passed, app: { slug: 'other' } }]).server,
    'all',
  );
});
