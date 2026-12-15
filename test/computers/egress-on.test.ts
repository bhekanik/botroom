import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { modernBash, pathWithModernBash } from '../support/modern-bash.ts';

const host = resolve(import.meta.dirname, '../../workers/host');
const bash = modernBash !== null;

function rig({ starts }: { starts: boolean }) {
  const root = mkdtempSync(join(tmpdir(), 'egress-on-'));
  const bin = join(root, 'bin'),
    home = join(root, 'home'),
    scripts = join(root, 'scripts'),
    units = join(root, 'units');
  for (const dir of [bin, home, scripts, units]) mkdirSync(dir);
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  const log = join(root, 'calls.log');

  const script = readFileSync(join(host, 'egress-on.sh'), 'utf8')
    .replace('[[ $EUID -eq 0 ]] ||', 'true ||')
    .replaceAll('/etc/systemd/system/', `${units}/`);
  writeFileSync(join(scripts, 'egress-on.sh'), script);
  copyFileSync(join(host, 'setup-linux-host.sh'), join(scripts, 'setup-linux-host.sh'));
  copyFileSync(
    join(host, 'botroom-computers-firewall.service'),
    join(scripts, 'botroom-computers-firewall.service'),
  );
  writeFileSync(
    join(units, 'botroom-computers-firewall.service'),
    '[Unit]\nDescription=old guard unit\n',
  );

  const releases = join(home, '.local/share/botroom/releases');
  const previous = join(releases, 'old/app'),
    link = join(home, '.local/share/botroom/current');
  const state = join(home, '.local/state/botroom-worker'),
    config = join(home, '.config/botroom-worker/config.json');
  for (const dir of [previous, state, join(home, '.config/botroom-worker')])
    mkdirSync(dir, { recursive: true });
  symlinkSync(previous, link);
  writeFileSync(join(state, 'journal'), 'before');
  writeFileSync(config, JSON.stringify({ stateDir: state, computerHost: { enabled: true } }));
  const release = join(root, 'release');
  mkdirSync(join(release, 'workers'), { recursive: true });
  writeFileSync(
    join(release, 'workers/computer-host.mjs'),
    'export const validateComputerHost = host => ({ image: "localhost/botroom-computer:latest", egress: { image: "docker.io/library/node:24-alpine" } });\n',
  );
  writeFileSync(
    join(release, 'workers/agent.mjs'),
    'import { readFileSync } from "node:fs";\nexport const loadConfig = path => JSON.parse(readFileSync(path, "utf8"));\n',
  );
  mkdirSync(join(release, 'workers/host'), { recursive: true });
  writeFileSync(
    join(release, 'workers/host/build-computer-image.sh'),
    `echo "build-computer-image $*" >> ${log}\n`,
  );
  spawnSync('tar', ['-c', '-f', join(root, 'release.tar'), '-C', release, '.']);

  stub('id', `[ "$1" = -u ] && echo 4242 || /usr/bin/id "$@"`);
  stub('getent', `echo "botcomputers:x:4242:4242::${home}:/bin/false"`);
  stub(
    'runuser',
    `echo "runuser $*" >> ${log}; while [ "$1" != -- ]; do shift; done; shift; exec "$@"`,
  );
  stub('chown', 'exit 0');
  stub('install', 'while [ $# -gt 2 ]; do shift; done; cp "$1" "$2"');
  stub('sleep', 'exit 0');
  stub('nft', 'exit 0');
  const caller = join(root, 'caller');
  mkdirSync(caller);
  stub(
    'podman',
    `[ "$(pwd -P)" = ${realpathSync(caller)} ] && { echo "cannot chdir to $PWD: Permission denied" >&2; exit 125; }; echo "podman $*" >> ${log}`,
  );
  stub('journalctl', `cat ${join(root, 'journal')} 2>/dev/null`);
  stub(
    'systemctl',
    `echo "systemctl $*" >> ${log}
case "$*" in
  "--user cat botroom-worker.service") printf '[Service]\\nWorkingDirectory=${link}\\nExecStart=${process.execPath} workers/agent.mjs --config ${config}\\n' ;;
  "--user show botroom-worker.service -p ActiveState --value") cat ${join(root, 'active')} ;;
  "--user start botroom-worker.service")
    if [ "$(readlink ${link})" != ${previous} ]; then
      echo after > ${join(state, 'journal')}
      ${
        starts
          ? `echo active > ${join(root, 'active')}; echo 'Host bot computers: guard proven.' > ${join(root, 'journal')}`
          : `echo failed > ${join(root, 'active')}; echo 'Worker stopped: guard not loaded' > ${join(root, 'journal')}`
      }
    else echo active > ${join(root, 'active')}; fi ;;
  "--user is-active botroom-worker.service") cat ${join(root, 'active')} ;;
  "is-active botroom-computers-firewall.service") echo active ;;
esac
exit 0`,
  );

  const result = spawnSync(
    modernBash ?? 'bash',
    [join(scripts, 'egress-on.sh'), join(root, 'release.tar'), 'new'],
    {
      cwd: caller,
      encoding: 'utf8',
      env: { PATH: `${bin}:${pathWithModernBash()}`, HOME: home },
      timeout: 30_000,
    },
  );
  return {
    result,
    root,
    units,
    link,
    previous,
    state,
    config,
    release: join(releases, 'new/app'),
    calls: () => readFileSync(log, 'utf8'),
  };
}

test(
  'egress-on installs the guard unit that loads at boot, builds the image with its key, and switches egress on',
  { skip: !bash && 'needs bash 5' },
  () => {
    const run = rig({ starts: true });
    assert.equal(run.result.status, 0, run.result.stderr);
    const unit = readFileSync(join(run.units, 'botroom-computers-firewall.service'), 'utf8');
    const pre = /^ExecStartPre=(.*)$/m.exec(unit)?.[1];
    assert.equal(
      pre,
      `${join(run.root, 'bin/runuser')} -u botcomputers -- env XDG_RUNTIME_DIR=/run/user/4242 systemctl --user start user.slice`,
    );
    assert.ok(run.calls().includes('systemctl restart botroom-computers-firewall.service'));
    assert.equal(readlinkSync(run.link), run.release);
    assert.equal(JSON.parse(readFileSync(run.config, 'utf8')).computerHost.egress.enabled, true);
    assert.ok(
      run.calls().includes('build-computer-image localhost/botroom-computer:latest'),
      'the image is built by the script that passes the key',
    );
    assert.doesNotMatch(run.calls(), /^podman build/m, 'no plain podman build, which has no key');
  },
);

test(
  'egress-on rolls a worker that does not start back to its release, config and state, and says what it did',
  { skip: !bash && 'needs bash 5' },
  () => {
    const run = rig({ starts: false });
    assert.equal(run.result.status, 1);
    assert.equal(readlinkSync(run.link), run.previous);
    assert.equal(
      JSON.parse(readFileSync(run.config, 'utf8')).computerHost.egress,
      undefined,
      'the config is the backed-up one',
    );
    assert.equal(
      readFileSync(join(run.state, 'journal'), 'utf8'),
      'before',
      'the state is the one copied while stopped',
    );
    assert.ok(
      readdir(join(run.state, '..')).some((name) => name.startsWith('botroom-worker.failed-')),
      'the failed state is kept to read',
    );
    assert.match(run.result.stderr, /did not start on new\. Rolling back/);
    assert.match(run.result.stderr, /Worker now: active/);
  },
);

function readdir(dir: string) {
  return existsSync(dir)
    ? spawnSync('ls', ['-a', dir], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)
    : [];
}
