import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';

const repo = new URL('../../', import.meta.url).pathname;
const script = join(repo, 'workers/host/build-computer-image.sh');
const context = join(repo, 'workers/image');
const hasOpenssl =
  spawnSync('sh', ['-c', 'command -v openssl'], { encoding: 'utf8' }).stdout.trim() !== '';
const idOf = (pem: Buffer) =>
  [
    ...createHash('sha256')
      .update(createPublicKey(pem).export({ type: 'spki', format: 'der' }))
      .digest('hex')
      .slice(0, 32),
  ]
    .map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)))
    .join('');

function host(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'botroom-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home'),
    bin = join(root, 'bin'),
    calls = join(root, 'podman.calls');
  for (const dir of [home, bin]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(bin, 'podman'), `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(calls)}\n`);
  chmodSync(join(bin, 'podman'), 0o755);
  const build = (args: string[] = [], env: Record<string, string> = {}) => {
    const result = spawnSync('bash', [script, ...args], {
      env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, ...env },
      encoding: 'utf8',
    });
    const argv = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : null;
    spawnSync('rm', ['-f', calls]);
    return { ...result, argv };
  };
  return { root, home, key: join(home, '.config/botroom/browse-extension.pem'), build };
}

test(
  'the first build makes the host’s key outside the repository, readable by the account only, and passes it as a secret with its id (D-851)',
  { skip: !hasOpenssl && 'needs openssl' },
  (t) => {
    const machine = host(t);
    const first = machine.build();
    assert.equal(first.status, 0, first.stderr);
    assert.equal(statSync(machine.key).mode & 0o777, 0o600);
    assert.equal(
      statSync(join(machine.home, '.config/botroom')).mode & 0o077,
      0,
      'its folder is the account’s',
    );
    const id = idOf(readFileSync(machine.key));
    assert.match(first.argv!.at(-1)!, /\/image$/);
    assert.equal(existsSync(first.argv!.at(-1)!), false);
    assert.deepEqual(first.argv!.slice(0, -1), [
      'build',
      '--secret',
      `id=browse-extension-key,src=${machine.key}`,
      '--build-arg',
      `BROWSE_EXTENSION_ID=${id}`,
      '--tag',
      'localhost/botroom-computer:latest',
    ]);
    assert.match(
      first.stderr,
      new RegExp(`made this host's browse extension key at ${machine.key}`),
    );
    const before = readFileSync(machine.key, 'utf8');
    const second = machine.build(['localhost/botroom-computer:test']);
    assert.equal(second.status, 0, second.stderr);
    assert.equal(readFileSync(machine.key, 'utf8'), before, 'never replaced');
    assert.ok(
      second.argv!.includes(`BROWSE_EXTENSION_ID=${id}`) &&
        second.argv!.includes('localhost/botroom-computer:test'),
    );
    assert.doesNotMatch(second.stderr, /made this host/);
  },
);

test(
  'a key another account could read, a link or a key inside the build context is refused, and nothing is built (D-851)',
  { skip: !hasOpenssl && 'needs openssl' },
  (t) => {
    const machine = host(t);
    assert.equal(machine.build().status, 0);
    chmodSync(machine.key, 0o640);
    const shared = machine.build();
    assert.notEqual(shared.status, 0);
    assert.match(shared.stderr, /readable by this account only/);
    assert.equal(shared.argv, null, 'podman never ran');
    chmodSync(machine.key, 0o600);
    const linked = join(machine.root, 'linked.pem');
    symlinkSync(machine.key, linked);
    const link = machine.build([], { BOTROOM_BROWSE_EXTENSION_KEY: linked });
    assert.match(link.stderr, /not a regular file/);
    assert.equal(link.argv, null);
    const inside = machine.build([], {
      BOTROOM_BROWSE_EXTENSION_KEY: join(context, 'never-made.pem'),
    });
    assert.notEqual(inside.status, 0);
    assert.equal(existsSync(join(context, 'never-made.pem')), false, 'no key is made there');
    assert.match(inside.stderr, /inside the build context/);
    assert.equal(inside.argv, null);
  },
);

test(
  'BOTROOM_COMPUTER_BASE_IMAGE builds a thin Containerfile on top of the prebuilt base stage',
  { skip: !hasOpenssl && 'needs openssl' },
  (t) => {
    const machine = host(t);
    const result = machine.build([], {
      BOTROOM_COMPUTER_BASE_IMAGE: 'ghcr.io/example/botroom-computer-base:latest',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.argv!.includes('--file'));
    assert.ok(result.argv!.includes('localhost/botroom-computer:latest'));

    const pruned = machine.build([], { BOTROOM_PRUNE_BUILD_CACHE: '1' });
    assert.equal(pruned.status, 0, pruned.stderr);
    assert.deepEqual(pruned.argv, ['image', 'prune', '-f']);

    const autoNoDefault = machine.build([], { BOTROOM_COMPUTER_BASE_IMAGE: 'auto' });
    assert.equal(autoNoDefault.status, 0, autoNoDefault.stderr);
    assert.equal(autoNoDefault.argv!.includes('--file'), false);

    const autoThin = machine.build([], {
      BOTROOM_COMPUTER_BASE_IMAGE: 'auto',
      BOTROOM_COMPUTER_BASE_IMAGE_DEFAULT: 'ghcr.io/example/botroom-computer-base:latest',
    });
    assert.equal(autoThin.status, 0, autoThin.stderr);
    assert.ok(autoThin.argv!.includes('--file'));

    const fallbackPodman = join(machine.root, 'bin', 'podman');
    writeFileSync(
      fallbackPodman,
      `#!/bin/sh\nif [ "$1" = "image" ] && [ "$2" = "exists" ]; then exit 1; fi\nif [ "$1" = "pull" ]; then exit 1; fi\nprintf '%s\\n' "$@" > ${JSON.stringify(join(machine.root, 'podman.calls'))}\n`,
    );
    chmodSync(fallbackPodman, 0o755);
    const autoFallback = machine.build([], {
      BOTROOM_COMPUTER_BASE_IMAGE: 'auto',
      BOTROOM_COMPUTER_BASE_IMAGE_DEFAULT: 'ghcr.io/example/botroom-computer-base:latest',
    });
    assert.equal(autoFallback.status, 0, autoFallback.stderr);
    assert.equal(autoFallback.argv!.includes('--file'), false);
    assert.ok(autoFallback.argv!.includes('localhost/botroom-computer:latest'));
  },
);

test('Containerfile base stage contains no Botroom scripts or policies so it can be published publicly', () => {
  const containerfile = readFileSync(join(context, 'Containerfile'), 'utf8');
  const [beforeFinal, finalStage] = containerfile.split(/^FROM base AS final$/m);
  assert.ok(beforeFinal && finalStage, 'Containerfile must split cleanly at FROM base AS final');
  assert.doesNotMatch(beforeFinal, /COPY\s+.*(botroom-|chromium-)/);
  assert.match(finalStage, /COPY\s+botroom-desktop/);
  assert.match(finalStage, /COPY\s+chromium-policy\.json/);
  assert.match(finalStage, /COPY\s+chromium-model-manifest\.json/);
});
