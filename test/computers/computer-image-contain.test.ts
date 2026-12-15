import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { imageScript } from '../support/desktop-image.ts';

const namespaces =
  spawnSync('unshare', ['-Urpf', '--mount-proc', 'true']).status === 0
    ? false
    : 'needs unprivileged pid namespaces';

function contain(browse: string, steps: string) {
  const root = mkdtempSync(join(tmpdir(), 'botroom-contain-'));
  const bin = join(root, 'bin');
  mkdirSync(join(root, 'image/bin'), { recursive: true });
  mkdirSync(join(root, 'tmp'), { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(root, 'image/bin/browse'), `#!/bin/sh\n${browse}\n`);
  chmodSync(join(root, 'image/bin/browse'), 0o755);
  const script = imageScript('botroom-contain', root, { bin });
  return spawnSync(
    'unshare',
    ['-Urpf', '--mount-proc', 'bash', '-c', steps.replaceAll('$CONTAIN', script)],
    {
      encoding: 'utf8',
      timeout: 60_000,
    },
  );
}

const ROGUES = `
  sleep 1000 & desktop=$!
  mkfifo $TMPDIR/opened
  bash -c 'read -r < $TMPDIR/opened; sleep 1000 & echo $! > $TMPDIR/tab; wait' & desktop_tree=$!
  sleep 0.3
  $CONTAIN record > $TMPDIR/baseline
  echo > $TMPDIR/opened
  until [ -s $TMPDIR/tab ]; do sleep 0.05; done
  desktop_tab=$(cat $TMPDIR/tab)
  setsid sleep 1000 & rogue=$!
  echo "$rogue 1" >> $TMPDIR/baseline
  (sleep 1000 & echo $! > $TMPDIR/loop-child; wait) & loop=$!
  until [ -s $TMPDIR/loop-child ]; do sleep 0.05; done
  loop_child=$(cat $TMPDIR/loop-child)
`;
const STATE = `
  for name in desktop desktop_tree desktop_tab rogue loop loop_child; do
    if kill -0 "\${!name}" 2>/dev/null; then echo "$name alive"; else echo "$name gone"; fi
  done
`;

test(
  'containment kills what started after the baseline, keeps the desktop and its children, and reloads the pages (D-1091)',
  { skip: namespaces },
  () => {
    const result = contain(
      `echo '{"ok":true,"value":"{\\"reloaded\\":2}"}'`,
      `export TMPDIR=$(mktemp -d)\n${ROGUES}\n$CONTAIN run < $TMPDIR/baseline; echo "exit=$?"\n${STATE}`,
    );
    const out = result.stdout;
    assert.match(out, /contained killed=3 reloaded=2/);
    assert.match(out, /exit=0/);
    assert.match(out, /desktop alive/);
    assert.match(out, /desktop_tree alive/);
    assert.match(out, /desktop_tab alive/, 'a tab the desktop opened after the baseline');
    assert.match(out, /rogue gone/, 'a new process on a pid the baseline holds');
    assert.match(out, /loop gone/);
    assert.match(out, /loop_child gone/);
  },
);

test(
  'containment fails, and says so, when the pages cannot be reloaded (D-1091)',
  { skip: namespaces },
  () => {
    for (const browse of ['exit 1', 'echo reloaded 2; exit 1', `echo '{"ok":true}'`]) {
      const result = contain(
        browse,
        `export TMPDIR=$(mktemp -d)\n${ROGUES}\n$CONTAIN run < $TMPDIR/baseline; echo "exit=$?"\n${STATE}`,
      );
      assert.match(result.stdout, /exit=4/, browse);
      assert.doesNotMatch(result.stdout, /contained killed/, browse);
    }
  },
);

test(
  'containment fails when something starts outside the baseline while the pages reload (D-1091)',
  { skip: namespaces },
  () => {
    const result = contain(
      `setsid sleep 1000 >/dev/null 2>&1 & echo '{"reloaded":1}'`,
      `export TMPDIR=$(mktemp -d)\n${ROGUES}\n$CONTAIN run < $TMPDIR/baseline; echo "exit=$?"`,
    );
    assert.match(result.stdout, /exit=3/);
    assert.doesNotMatch(result.stdout, /contained killed/);
  },
);

test(
  'containment refuses an empty or missing baseline and kills nothing (D-1091)',
  { skip: namespaces },
  () => {
    const result = contain(
      `echo '{"reloaded":1}'`,
      `sleep 1000 & other=$!\n$CONTAIN run < /dev/null; echo "exit=$?"; kill -0 $other && echo other alive`,
    );
    assert.match(result.stdout, /exit=2/);
    assert.match(result.stdout, /other alive/);
  },
);
