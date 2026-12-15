import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { validateConfig } from '../../workers/agent.mjs';

const root = resolve(import.meta.dirname, '..', '..');
const script = join(root, 'workers/host/setup-linux-host.sh');

function sh(snippet: string, env: Record<string, string> = {}) {
  const result = spawnSync('bash', ['-c', `source "$1"; ${snippet}`, 'setup-test', script], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  return { status: result.status, out: result.stdout, err: result.stderr };
}

test('the hosting account gets a subordinate id range nobody else holds', () => {
  const dir = mkdtempSync(join(tmpdir(), 'subid-'));
  try {
    const subuid = join(dir, 'subuid'),
      subgid = join(dir, 'subgid');
    const start = (uid: string, gid: string) => {
      writeFileSync(subuid, uid);
      writeFileSync(subgid, gid);
      const missing = join(dir, 'missing');
      const found = [
        [missing, subuid, subgid],
        [subuid, subgid, missing],
      ].map((files) => sh(`free_subid_start 65536 ${files.map((f) => `"${f}"`).join(' ')}`));
      for (const { status, err } of found)
        assert.equal(status, 0, err || 'a missing file is empty');
      assert.equal(found[0]!.out, found[1]!.out);
      return Number(found[0]!.out.trim());
    };
    assert.equal(start('bhekanik:100000:65536\n', 'bhekanik:100000:65536\n'), 200000);
    assert.equal(start('a:200000:65536\n', ''), 265536);
    assert.equal(start('a:150000:60000\nb:210000:65536\n', 'c:275536:10\n'), 275546);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the guard names the hosting account and changes nothing else, and a template of another shape is refused', () => {
  const template = join(root, 'workers/host/egress-guard.nft');
  const guard = sh(`render_guard 1004 "${template}"`);
  assert.equal(guard.status, 0, guard.err);
  const rules = guard.out.split('\n').filter((line) => /^\s+socket cgroupv2/.test(line));
  assert.deepEqual(rules, [
    '    socket cgroupv2 level 4 "user.slice/user-1004.slice/user@1004.service/user.slice" jump guard',
  ]);
  const original = sh(`cat "${template}"`).out.split('\n');
  const changed = guard.out.split('\n').filter((line, index) => line !== original[index]);
  assert.equal(changed.length, 1, 'only the rule line changes');

  const reshaped = join(mkdtempSync(join(tmpdir(), 'guard-')), 'guard.nft');
  writeFileSync(
    reshaped,
    'table inet botroom_computers {\n  chain output {\n    meta skuid "botcomputers" jump guard\n  }\n}\n',
  );
  const refused = sh(`render_guard 1004 "${reshaped}"`);
  assert.notEqual(refused.status, 0);
  assert.match(refused.err, /unexpected shape/);
  rmSync(resolve(reshaped, '..'), { recursive: true, force: true });
});

test('the worker config hosts only, with egress on, and egress-on.sh can read the unit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'host-config-'));
  try {
    const bin = join(dir, 'bin'),
      workspace = join(dir, 'workspace');
    mkdirSync(bin);
    mkdirSync(workspace);
    writeFileSync(join(bin, 'podman'), '#!/bin/sh\n');
    chmodSync(join(bin, 'podman'), 0o755);
    const rendered = sh(
      `render_worker_config "${process.execPath}" "Workbox bot computers" https://vps.example.ts.net:8443 "${join(dir, 'state')}" workbox-host "${workspace}" 6`,
    );
    assert.equal(rendered.status, 0, rendered.err);
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    let config;
    try {
      config = validateConfig(JSON.parse(rendered.out));
    } finally {
      process.env.PATH = path;
    }
    assert.equal(config.name, 'Workbox bot computers');
    assert.deepEqual(
      [
        Object.keys(config.commands),
        Object.keys(config.engines),
        config.fileAccess,
        config.approvals,
        config.generalExecution,
      ],
      [[], [], [], false, false],
    );
    assert.equal(config.computerHost!.maxRunning, 6);
    assert.equal(config.computerHost!.network, 'isolated');
    assert.equal(config.computerHost!.egress!.enabled, true);

    const unit = sh(
      `render_worker_unit /opt/botroom/node-v24.22.2-linux-x64/bin/node /var/lib/botcomputers/.local/share/botroom/current /var/lib/botcomputers/.config/botroom-worker/config.json`,
    ).out;
    const reader = readFileSync(join(root, 'workers/host/egress-on.sh'), 'utf8')
      .split('\n')
      .filter((line) => /^(?:LINK|EXEC|NODE|CONFIG)=/.test(line));
    assert.equal(reader.length, 4, 'the lines egress-on.sh reads the unit with');
    const result = spawnSync(
      'bash',
      ['-c', ['UNIT=$(cat)', ...reader, 'echo "$LINK|$NODE|$CONFIG"'].join('\n')],
      { input: unit, encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      result.stdout.trim(),
      '/var/lib/botcomputers/.local/share/botroom/current|/opt/botroom/node-v24.22.2-linux-x64/bin/node|/var/lib/botcomputers/.config/botroom-worker/config.json',
    );
    assert.match(unit, /^Environment=DBUS_SESSION_BUS_ADDRESS=unix:path=%t\/bus$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parse_args accepts local checkout defaults, loopback localhost coordinators, and rejects remote HTTP', () => {
  const local = sh(
    'parse_args --coordinator http://localhost:4310 && echo "$COORDINATOR|$FROM_DIR|$RELEASE|$NODE_TAR"',
  );
  assert.equal(local.status, 0, local.err);
  const [coordinator, fromDir, release, nodeTar] = local.out.trim().split('|');
  assert.equal(coordinator, 'http://localhost:4310');
  assert.equal(fromDir, root);
  assert.equal(release, '');
  assert.equal(nodeTar, '');

  const loopbackIp = sh(
    'parse_args --coordinator http://127.0.0.1:4310 --from-dir /tmp/botroom && echo "$COORDINATOR|$FROM_DIR"',
  );
  assert.equal(loopbackIp.status, 0, loopbackIp.err);
  assert.equal(loopbackIp.out.trim(), 'http://127.0.0.1:4310|/tmp/botroom');

  const remoteHttp = sh('parse_args --coordinator http://10.0.0.5:4310');
  assert.notEqual(remoteHttp.status, 0);
  assert.match(remoteHttp.err, /must be an https origin/);

  const aptPkgs = sh('printf "%s\\n" "${APT_REQUIRED_PACKAGES[@]}"');
  assert.equal(aptPkgs.status, 0, aptPkgs.err);
  assert.ok(aptPkgs.out.split('\n').includes('iptables'));

  const source = readFileSync(script, 'utf8');
  assert.match(source, /install -d -m 0755 \/var\/lib\/cni/);
  assert.match(source, /BOTROOM_COMPUTER_BASE_IMAGE="\$\{BOTROOM_COMPUTER_BASE_IMAGE:-auto\}"/);
});

test('detect_nameservers and render_guard adapt to non-systemd-resolved hosts and dnf packages are defined', () => {
  const dir = mkdtempSync(join(tmpdir(), 'resolv-'));
  try {
    const resolv = join(dir, 'resolv.conf');
    writeFileSync(
      resolv,
      '# comment\nnameserver 1.1.1.1\nnameserver 10.0.0.2 # inline\nnameserver 1.1.1.1\nnameserver 2606:4700:4700::1111\n',
    );
    const detected = sh(`detect_nameservers "${resolv}"`);
    assert.equal(detected.status, 0, detected.err);
    assert.deepEqual(detected.out.trim().split('\n'), [
      '1.1.1.1',
      '10.0.0.2',
      '2606:4700:4700::1111',
    ]);

    const template = join(root, 'workers/host/egress-guard.nft');
    const rendered = sh(`render_guard 1004 "${template}" 1.1.1.1 10.0.0.2 2606:4700:4700::1111`);
    assert.equal(rendered.status, 0, rendered.err);
    assert.match(
      rendered.out,
      /ip daddr \{ 1\.1\.1\.1, 10\.0\.0\.2 \} meta l4proto \{ tcp, udp \} th dport 53 accept/,
    );
    assert.match(
      rendered.out,
      /ip6 daddr 2606:4700:4700::1111 meta l4proto \{ tcp, udp \} th dport 53 accept/,
    );

    const dnfPkgs = sh('printf "%s\\n" "${DNF_REQUIRED_PACKAGES[@]}"');
    assert.equal(dnfPkgs.status, 0, dnfPkgs.err);
    assert.ok(dnfPkgs.out.split('\n').includes('podman'));
    assert.ok(dnfPkgs.out.split('\n').includes('nftables'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
