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
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { modernBash, pathWithModernBash } from '../support/modern-bash.ts';

const host = resolve(import.meta.dirname, '../../workers/host');
const bash = modernBash !== null;

function rig({
  outcome,
  terminal = false,
}: {
  outcome: 'proven' | 'open' | 'stops';
  terminal?: boolean;
}) {
  const root = mkdtempSync(join(tmpdir(), 'update-host-worker-'));
  const bin = join(root, 'bin'),
    home = join(root, 'home'),
    scripts = join(root, 'scripts'),
    units = join(root, 'units'),
    etc = join(root, 'etc');
  for (const dir of [bin, home, scripts, units, etc]) mkdirSync(dir);
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  const log = join(root, 'calls.log');

  const script = readFileSync(join(host, 'update-host-worker.sh'), 'utf8')
    .replace('[[ $EUID -eq 0 ]] ||', 'true ||')
    .replaceAll('/etc/systemd/system/', `${units}/`)
    .replaceAll('/etc/botroom', etc);
  writeFileSync(join(scripts, 'update-host-worker.sh'), script);
  copyFileSync(join(host, 'setup-linux-host.sh'), join(scripts, 'setup-linux-host.sh'));
  copyFileSync(
    join(host, 'botroom-computers-firewall.service'),
    join(scripts, 'botroom-computers-firewall.service'),
  );
  writeFileSync(
    join(units, 'botroom-computers-firewall.service'),
    '[Unit]\nDescription=old guard unit\n',
  );
  writeFileSync(join(etc, 'computers.nft'), 'table inet botroom_computers {}\n');

  const releases = join(home, '.local/share/botroom/releases');
  const previous = join(releases, 'old/app'),
    link = join(home, '.local/share/botroom/current');
  const state = join(home, '.local/state/botroom-worker'),
    config = join(home, '.config/botroom-worker/config.json');
  const unit = join(home, '.config/systemd/user/botroom-worker.service');
  for (const dir of [
    previous,
    state,
    join(home, '.config/botroom-worker'),
    join(home, '.config/systemd/user'),
  ])
    mkdirSync(dir, { recursive: true });
  symlinkSync(previous, link);
  writeFileSync(join(state, 'journal'), 'before');
  const configText = JSON.stringify({ stateDir: state, computerHost: { enabled: true } });
  const unitText = `[Service]\nWorkingDirectory=${link}\nExecStart=${process.execPath} workers/agent.mjs --config ${config}\n`;
  writeFileSync(config, configText);
  writeFileSync(unit, unitText);
  const release = join(root, 'release');
  mkdirSync(join(release, 'workers'), { recursive: true });
  mkdirSync(join(release, 'workers/host'), { recursive: true });
  writeFileSync(
    join(release, 'workers/agent.mjs'),
    'import { readFileSync } from "node:fs";\nexport const loadConfig = path => JSON.parse(readFileSync(path, "utf8"));\n',
  );
  for (const file of ['egress-guard.nft', 'botroom-computers-firewall.service'])
    copyFileSync(join(host, file), join(release, 'workers/host', file));
  spawnSync('tar', ['-c', '-f', join(root, 'release.tar'), '-C', release, '.']);

  stub('id', `[ "$1" = -u ] && echo 4242 || /usr/bin/id "$@"`);
  stub('getent', `echo "botcomputers:x:4242:4242::${home}:/bin/false"`);
  stub(
    'runuser',
    `echo "runuser $*" >> ${log}; while [ "$1" != -- ]; do shift; done; shift; exec "$@"`,
  );
  stub('chown', 'exit 0');
  stub(
    'install',
    'if [ "$1" = -d ]; then exit 0; fi; while [ $# -gt 2 ]; do shift; done; cp "$1" "$2"',
  );
  stub('sleep', 'exit 0');
  stub(
    'ps',
    `echo " 77 0::/user.slice/user-4242.slice/user@4242.service/user.slice/botroom-podman-x.scope /usr/bin/pasta --config-net"`,
  );
  stub(
    'nft',
    `echo "nft $*" >> ${log}
[ "$1" = list ] && printf 'table inet botroom_computers {\\n  socket cgroupv2 level 4 "user.slice/user-4242.slice/user@4242.service/user.slice" jump guard\\n  ip daddr { 10.0.0.0/8 } counter packets 3 bytes 180 drop\\n}\\n'
exit 0`,
  );
  stub('journalctl', `cat ${join(root, 'journal')} 2>/dev/null`);
  const started = {
    proven: `echo active > ${join(root, 'active')}; echo 'BuildHost bot computers: guard proven. A probe on isolated could not reach 192.168.1.50, 100.64.0.20. Offering computer:host.' > ${join(root, 'journal')}`,
    open: `echo active > ${join(root, 'active')}; echo 'BuildHost bot computers: not contained (guard_open): a probe on isolated reached 192.168.1.50. Not offering computer:host.' > ${join(root, 'journal')}`,
    stops: `echo failed > ${join(root, 'active')}; echo 'Worker stopped: no coordinator' > ${join(root, 'journal')}`,
  }[outcome];
  stub(
    'systemctl',
    `echo "systemctl $*" >> ${log}
case "$*" in
  "--user show botroom-worker.service -p FragmentPath --value") echo ${unit} ;;
  "--user show botroom-worker.service -p ActiveState --value") cat ${join(root, 'active')} ;;
  "--user start botroom-worker.service")
    if [ "$(readlink ${link})" != ${previous} ]; then echo after > ${join(state, 'journal')}; echo '# new' >> ${unit}; echo '{}' > ${config}; ${started}
    else echo active > ${join(root, 'active')}; fi ;;
  "--user is-active botroom-worker.service") cat ${join(root, 'active')} ;;
  "is-active botroom-computers-firewall.service"|"is-active -q botroom-computers-firewall.service") echo active ;;
esac
exit 0`,
  );

  const args = [join(scripts, 'update-host-worker.sh'), join(root, 'release.tar'), 'new'];
  const env = { PATH: `${bin}:${pathWithModernBash()}`, HOME: home, SHELL: '/bin/sh' };
  const result = terminal
    ? inTerminal(root, args, env)
    : spawnSync(modernBash ?? 'bash', args, { encoding: 'utf8', env, timeout: 30_000 });
  return {
    result,
    etc,
    units,
    link,
    previous,
    state,
    unit,
    config,
    before: { unit: unitText, config: configText },
    release: join(releases, 'new/app'),
    home,
    calls: () => readFileSync(log, 'utf8'),
  };
}

function inTerminal(root: string, args: string[], env: NodeJS.ProcessEnv) {
  const wrap = join(root, 'terminal.sh');
  writeFileSync(wrap, 'stty rows 48 cols 160; bash "$@"; echo "EXIT:$?"\n');
  const command: [string, string[]] =
    process.platform === 'darwin'
      ? ['script', ['-q', '/dev/null', 'bash', wrap, ...args]]
      : ['script', ['-qec', ['bash', wrap, ...args].join(' '), '/dev/null']];
  const run = spawnSync(...command, {
    encoding: 'utf8',
    env,
    timeout: 30_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const status = Number(/EXIT:(\d+)/.exec(run.stdout)?.[1] ?? NaN);
  return { ...run, status, stderr: run.stdout };
}

const backups = (run: { home: string }) => join(run.home, '.local/share/botroom/backups');
const ls = (dir: string) =>
  existsSync(dir)
    ? spawnSync('ls', ['-a', dir], { encoding: 'utf8' })
        .stdout.split('\n')
        .filter((name) => name && !name.startsWith('.'))
    : [];

test(
  'update-host-worker keeps the guard counters, reloads the guard for this uid while the worker is stopped, and switches the release',
  { skip: !bash && 'needs bash 5' },
  () => {
    const run = rig({ outcome: 'proven', terminal: true });
    assert.equal(run.result.status, 0, run.result.stderr);
    assert.doesNotMatch(run.result.stdout, /does not offer computer:host/);
    assert.match(
      readFileSync(join(run.etc, 'computers.nft'), 'utf8'),
      /socket cgroupv2 level 4 "user\.slice\/user-4242\.slice\/user@4242\.service\/user\.slice" jump guard/,
    );
    assert.match(
      readFileSync(join(run.units, 'botroom-computers-firewall.service'), 'utf8'),
      /^ExecStartPre=.* -u botcomputers -- .*systemctl --user start user\.slice$/m,
    );
    const calls = run.calls().split('\n');
    const stop = calls.indexOf('systemctl --user stop botroom-worker.service'),
      reload = calls.indexOf('systemctl restart botroom-computers-firewall.service');
    const start = calls.indexOf('systemctl --user start botroom-worker.service');
    assert.ok(
      stop >= 0 && reload > stop && start > reload,
      'the guard reloads while the worker is stopped, before it starts',
    );
    assert.ok(calls.indexOf('systemctl daemon-reload') < reload);
    assert.doesNotMatch(
      readFileSync(join(run.units, 'botroom-computers-firewall.service'), 'utf8'),
      /^ExecStop=/m,
      'a restart never removes the table',
    );
    assert.equal(
      calls.some((call) => call.startsWith('nft delete')),
      false,
      'never a gap with no table',
    );
    const [backup] = ls(backups(run));
    assert.match(
      readFileSync(join(backups(run), backup!, 'guard-before.txt'), 'utf8'),
      /counter packets 3/,
    );
    assert.equal(readlinkSync(run.link), run.release);
    assert.match(run.result.stdout, /guard proven/);
  },
);

test(
  'update-host-worker leaves a worker that cannot prove its guard running and offering nothing, and exits 2 with the evidence',
  { skip: !bash && 'needs bash 5' },
  () => {
    const run = rig({ outcome: 'open' });
    assert.equal(run.result.status, 2);
    assert.equal(
      readlinkSync(run.link),
      run.release,
      'the older release fails closed the same way, so there is nothing to roll back to',
    );
    assert.match(run.result.stderr, /does not offer computer:host/);
    assert.match(run.result.stderr, /botroom-podman-x\.scope \/usr\/bin\/pasta/);
  },
);

test(
  'update-host-worker rolls a worker that does not start back to its release, unit, config and state',
  { skip: !bash && 'needs bash 5' },
  () => {
    const run = rig({ outcome: 'stops' });
    assert.equal(run.result.status, 1);
    assert.equal(readlinkSync(run.link), run.previous);
    assert.equal(
      readFileSync(join(run.state, 'journal'), 'utf8'),
      'before',
      'the state is the one copied while stopped',
    );
    assert.deepEqual(
      { unit: readFileSync(run.unit, 'utf8'), config: readFileSync(run.config, 'utf8') },
      run.before,
      'the unit and the config are the ones backed up before the update',
    );
    assert.ok(
      ls(join(run.state, '..')).some((name) => name.startsWith('botroom-worker.failed-')),
      'the failed state is kept to read',
    );
    assert.match(run.result.stderr, /did not start on new\. Rolling back/);
  },
);
