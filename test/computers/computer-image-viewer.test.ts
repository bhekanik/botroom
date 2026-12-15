import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { imageScript } from '../support/desktop-image.ts';
import { VIEWER_LABEL, VIEWER_VERSION } from '../../workers/person-viewer.ts';

const image = new URL('../../workers/image/', import.meta.url).pathname;

const XDG = Object.fromEntries(
  [
    'CONFIG_HOME',
    'DATA_HOME',
    'CACHE_HOME',
    'STATE_HOME',
    'CONFIG_DIRS',
    'DATA_DIRS',
    'RUNTIME_DIR',
  ].map((name) => [`XDG_${name}`, '/home/botroom/planted']),
);

function viewer(env: NodeJS.ProcessEnv) {
  const root = mkdtempSync(join(tmpdir(), 'botroom-viewer-image-'));
  const home = join(root, 'home');
  for (const dir of [home, join(root, 'tmp'), join(root, 'image/bin')])
    mkdirSync(dir, { recursive: true });
  const record = join(root, 'voxl.ran');
  writeFileSync(
    join(root, 'image/bin/voxl'),
    `#!/bin/sh\n{ printf '%s\\n' "$@"; echo "--"; echo "PWD=$PWD"; echo "HOME=$HOME"; echo "DISPLAY=$DISPLAY"; echo "PASSWORD=$VOXL_PASSWORD"; echo "FILES=$(ls -A "$HOME")"; env | grep '^XDG_'; } > ${JSON.stringify(record)}\n`,
  );
  chmodSync(join(root, 'image/bin/voxl'), 0o755);
  const result = spawnSync(
    'bash',
    [imageScript('botroom-viewer', root, { bin: join(root, 'bin') })],
    { cwd: home, env: { PATH: '/usr/bin:/bin', HOME: home, ...XDG, ...env }, encoding: 'utf8' },
  );
  if (!existsSync(record)) return { result };
  const [argv, rest] = readFileSync(record, 'utf8').split('--\n');
  return {
    result,
    root,
    home,
    argv: argv!.trim().split('\n'),
    env: Object.fromEntries(
      rest!
        .trim()
        .split('\n')
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    ),
  };
}

const START = { VOXL_PASSWORD: 'secret-from-the-worker', VOXL_PORT: '24817', VOXL_MODE: 'control' };

test('botroom-viewer starts voxl on the loopback at the worker’s port with sharing off, read-only to watch, from / with a new empty home', () => {
  const { argv, env, root, home } = viewer(START) as Required<ReturnType<typeof viewer>>;
  const control = [
    '--addr=127.0.0.1',
    '--port=24817',
    '--enable-clipboard=false',
    '--file-transfers=none',
    '--audio-enabled=false',
    '--microphone-enabled=false',
    '--enable-resize=false',
    '--allowed-hosts=localhost',
  ];
  assert.deepEqual(argv, control);
  assert.deepEqual(viewer({ ...START, VOXL_MODE: 'watch' }).argv, [...control, '--read-only=true']);
  assert.equal(env.PWD, '/');
  assert.equal(env.DISPLAY, ':0');
  assert.equal(
    env.PASSWORD,
    'secret-from-the-worker',
    'voxl reads the password from its environment',
  );
  assert.ok(
    env.HOME!.startsWith(join(root, 'tmp', 'botroom-viewer.')) && env.HOME !== home,
    env.HOME!,
  );
  assert.equal(env.FILES, '', 'the home is empty');
  for (const name of Object.keys(XDG)) assert.equal(env[name], undefined, name);
  const refusals: [NodeJS.ProcessEnv, RegExp][] = [
    [{ ...START, VOXL_PASSWORD: '' }, /VOXL_PASSWORD is not set/],
    [{ ...START, VOXL_PORT: '6901' }, /VOXL_PORT must be/],
    [{ ...START, VOXL_PORT: '24817 --read-only=false' }, /VOXL_PORT must be/],
    [{ ...START, VOXL_MODE: 'Watch' }, /VOXL_MODE must be/],
  ];
  for (const [given, why] of refusals) {
    const refused = viewer(given);
    assert.equal(refused.result.status, 64, JSON.stringify(given));
    assert.equal(refused.argv, undefined, 'voxl never ran');
    assert.match(refused.result.stderr, why);
  }
});

test('the image pins voxl to a full commit, labels the viewer version the worker reads from it, and publishes no port', () => {
  const build = readFileSync(join(image, 'Containerfile'), 'utf8');
  const sha = /^ARG VOXL_SHA=([0-9a-f]{40})$/m.exec(build)?.[1];
  assert.ok(sha, 'voxl is pinned to a full commit');
  assert.equal(VIEWER_VERSION, `voxl-${sha!.slice(0, 8)}`);
  assert.match(
    build,
    new RegExp(`^LABEL ${VIEWER_LABEL.replace(/\./g, '\\.')}="${VIEWER_VERSION}"$`, 'm'),
  );
  assert.doesNotMatch(build, /^EXPOSE/m);
});
