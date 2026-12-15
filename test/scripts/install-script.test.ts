import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  dnsRecordName,
  extractTailscaleStatus,
  isValidDomain,
  isValidEmail,
  normalizeDomain,
  preflightBotComputers,
  renderInstallEnv,
} from '../../scripts/configure.ts';
import { modernBash } from '../support/modern-bash.ts';

const installScript = resolve('install.sh');
const configureScript = resolve('configure.sh');
const bootstrapScript = resolve('bootstrap.sh');
const dockerConfigureScript = resolve('scripts/docker-configure.sh');
const bash = linuxHostBash();

function linuxHostBash() {
  if (modernBash) return modernBash;
  throw new Error(
    'install.sh targets the bash 5 that Linux hosts ship; put bash 5 on PATH (brew install bash on macOS).',
  );
}

test('configure.sh and install.sh pass bash syntax checks and print usage for --help', () => {
  for (const file of [configureScript, installScript]) {
    const syntax = spawnSync(bash, ['-n', file], { encoding: 'utf8' });
    assert.equal(syntax.status, 0, syntax.stderr);
  }

  const configureHelp = spawnSync(bash, [configureScript, '--help'], { encoding: 'utf8' });
  assert.equal(configureHelp.status, 0, configureHelp.stderr);
  assert.match(configureHelp.stdout, /sudo bash configure\.sh/);
  assert.match(configureHelp.stdout, /--env-file/);
  assert.match(configureHelp.stdout, /--write-only/);

  const installHelp = spawnSync(bash, [installScript, '--help'], { encoding: 'utf8' });
  assert.equal(installHelp.status, 0, installHelp.stderr);
  assert.match(installHelp.stdout, /sudo bash install\.sh --env-file/);
  assert.match(installHelp.stdout, /--domain/);
  assert.match(installHelp.stdout, /--tailscale/);
});

test('install.sh refuses invalid arguments cleanly before touching the host', () => {
  const bad = spawnSync(bash, [installScript, '--unknown-flag'], { encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /Unknown option: --unknown-flag/);

  const badPort = spawnSync(bash, [installScript, '--local', '--port', '99999'], {
    encoding: 'utf8',
  });
  assert.notEqual(badPort.status, 0);
  assert.match(badPort.stderr, /--port must be between 1 and 65535/);
});

test('configure.sh --write-only writes mode 0600 install.env for https, tailscale, and local modes', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-configure-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const httpsEnv = join(dir, 'https.env');
  const httpsRun = spawnSync(
    bash,
    [
      configureScript,
      '--write-only',
      '--skip-dns-check',
      '--domain',
      'https://Botroom.Example.com/',
      '--email',
      'Owner@Example.com',
      '--no-bot-computers',
      '--env-file',
      httpsEnv,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(httpsRun.status, 0, httpsRun.stderr);
  assert.equal(statSync(httpsEnv).mode & 0o777, 0o600);
  assert.equal(
    readFileSync(httpsEnv, 'utf8'),
    [
      'BOTROOM_INSTALL_MODE=https',
      'BOTROOM_INSTALL_DOMAIN=botroom.example.com',
      'BOTROOM_INSTALL_EMAIL=owner@example.com',
      'BOTROOM_INSTALL_PORT=4310',
      'BOTROOM_INSTALL_BOT_COMPUTERS=0',
      'BOTROOM_INSTALL_FORCE_ENV=0',
      '',
    ].join('\n'),
  );

  const tailscaleEnv = join(dir, 'tailscale.env');
  const tailscaleRun = spawnSync(
    bash,
    [
      configureScript,
      '--write-only',
      '--tailscale',
      '--domain',
      'vps.tail1234.ts.net',
      '--email',
      'bk@example.com',
      '--with-bot-computers',
      '--env-file',
      tailscaleEnv,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(tailscaleRun.status, 0, tailscaleRun.stderr);
  assert.equal(statSync(tailscaleEnv).mode & 0o777, 0o600);
  assert.equal(
    readFileSync(tailscaleEnv, 'utf8'),
    [
      'BOTROOM_INSTALL_MODE=tailscale',
      'BOTROOM_INSTALL_DOMAIN=vps.tail1234.ts.net',
      'BOTROOM_INSTALL_EMAIL=bk@example.com',
      'BOTROOM_INSTALL_PORT=4310',
      'BOTROOM_INSTALL_BOT_COMPUTERS=1',
      'BOTROOM_INSTALL_FORCE_ENV=0',
      '',
    ].join('\n'),
  );

  const localEnv = join(dir, 'local.env');
  const localRun = spawnSync(
    bash,
    [
      configureScript,
      '--write-only',
      '--local',
      '--port',
      '4410',
      '--with-bot-computers',
      '--env-file',
      localEnv,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(localRun.status, 0, localRun.stderr);
  assert.equal(statSync(localEnv).mode & 0o777, 0o600);
  assert.equal(
    readFileSync(localEnv, 'utf8'),
    [
      'BOTROOM_INSTALL_MODE=local',
      'BOTROOM_INSTALL_DOMAIN=',
      'BOTROOM_INSTALL_EMAIL=',
      'BOTROOM_INSTALL_PORT=4410',
      'BOTROOM_INSTALL_BOT_COMPUTERS=1',
      'BOTROOM_INSTALL_FORCE_ENV=0',
      '',
    ].join('\n'),
  );
});

test('install.sh validates --env-file safely without executing shell commands and honors CLI overrides', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-install-env-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const marker = join(dir, 'pwned');
  const injectedEnv = join(dir, 'injected.env');
  writeFileSync(
    injectedEnv,
    `BOTROOM_INSTALL_MODE=https\nBOTROOM_INSTALL_DOMAIN=$(touch ${marker})\nBOTROOM_INSTALL_EMAIL=owner@example.com\n`,
  );
  const injectedRun = spawnSync(bash, [installScript, '--env-file', injectedEnv], {
    encoding: 'utf8',
  });
  assert.notEqual(injectedRun.status, 0);
  assert.equal(
    existsSync(marker),
    false,
    'env file parser must never evaluate shell substitutions',
  );
  assert.match(injectedRun.stderr, /Invalid domain name/);

  const unknownKeyEnv = join(dir, 'unknown.env');
  writeFileSync(unknownKeyEnv, 'BOTROOM_INSTALL_MODE=local\nUNEXPECTED_KEY=1\n');
  const unknownRun = spawnSync(bash, [installScript, '--env-file', unknownKeyEnv], {
    encoding: 'utf8',
  });
  assert.notEqual(unknownRun.status, 0);
  assert.match(unknownRun.stderr, /Unknown setting in .*UNEXPECTED_KEY/);

  const validEnv = join(dir, 'valid.env');
  writeFileSync(
    validEnv,
    [
      '# comment line',
      'BOTROOM_INSTALL_MODE="https"',
      "BOTROOM_INSTALL_DOMAIN='botroom.example.com'",
      'BOTROOM_INSTALL_EMAIL=owner@example.com',
      'BOTROOM_INSTALL_PORT=4310',
      'BOTROOM_INSTALL_BOT_COMPUTERS=1',
      'BOTROOM_INSTALL_FORCE_ENV=0',
    ].join('\n'),
  );
  const parsed = spawnSync(
    bash,
    [
      '-c',
      `source <(sed '$d' "$1"); parse_args --env-file "$2" --no-bot-computers --port 4510; resolve_config; printf '%s|%s|%s|%s|%s\\n' "$MODE" "$DOMAIN" "$EMAIL" "$PORT" "$BOT_COMPUTERS"`,
      'test',
      installScript,
      validEnv,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.equal(parsed.stdout.trim(), 'https|botroom.example.com|owner@example.com|4510|0');
});

test('configure helpers normalize domains, validate emails, extract Tailscale JSON, and render install.env', () => {
  assert.equal(normalizeDomain('  HTTPS://Botroom.Example.com/login '), 'botroom.example.com');
  assert.equal(isValidDomain('botroom.example.com'), true);
  assert.equal(isValidDomain('not a domain'), false);
  assert.equal(isValidEmail('Alex@Example.com'), true);
  assert.equal(isValidEmail('invalid-email'), false);
  assert.equal(dnsRecordName('botroom.example.com'), 'botroom');
  assert.equal(dnsRecordName('example.com'), '@');

  const ts = extractTailscaleStatus(
    JSON.stringify({
      BackendState: 'Running',
      Self: { DNSName: 'botroom-vps.tail1234.ts.net.', UserID: 12345 },
      User: { '12345': { LoginName: 'Alex@Example.com ' } },
    }),
  );
  assert.deepEqual(ts, {
    state: 'Running',
    dns: 'botroom-vps.tail1234.ts.net',
    login: 'alex@example.com',
  });

  assert.match(
    renderInstallEnv({
      mode: 'tailscale',
      domain: 'botroom-vps.tail1234.ts.net',
      email: 'alex@example.com',
      port: 4310,
      botComputers: true,
      forceEnv: false,
    }),
    /BOTROOM_INSTALL_MODE=tailscale/,
  );
});

test('install.sh print_summary includes URL, Tailscale sign-in note, Linux PWA guidance, and retry command when bot computers fail', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-summary-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const summaryPath = join(dir, 'install-summary.txt');
  const logPath = join(dir, 'install.log');
  const envPath = join(dir, 'install.env');
  const run = spawnSync(
    bash,
    [
      '-c',
      `source <(sed '$d' "$1"); MODE=tailscale; DOMAIN=vps.tail1234.ts.net; EMAIL=bk@example.com; PORT=4310; INSTALL_DIR="$2"; ENV_FILE="$3"; LOG_FILE="$4"; SUMMARY_FILE="$5"; BOT_COMPUTERS_FAILED=1; print_summary`,
      'test',
      installScript,
      dir,
      envPath,
      logPath,
      summaryPath,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.equal(statSync(summaryPath).mode & 0o777, 0o600);
  const text = readFileSync(summaryPath, 'utf8');
  assert.match(text, /https:\/\/vps\.tail1234\.ts\.net/);
  assert.match(text, /Tailscale verifies your/);
  assert.match(text, /no separate Linux desktop app/);
  assert.match(text, /Install app/);
  assert.match(text, /sudo bash .*install\.sh --env-file/);
});

test('preflightBotComputers detects missing cgroup v2 or resolv.conf nameservers cleanly', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-preflight-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const controllers = join(dir, 'cgroup.controllers');
  const resolv = join(dir, 'resolv.conf');

  const missing = preflightBotComputers({
    cgroupControllersPath: controllers,
    resolvConfPath: resolv,
  });
  assert.equal(missing.ready, false);
  assert.equal(missing.reasons.length, 2);

  writeFileSync(controllers, 'cpu memory pids\n');
  writeFileSync(resolv, 'nameserver 1.1.1.1\n');
  const ready = preflightBotComputers({
    cgroupControllersPath: controllers,
    resolvConfPath: resolv,
  });
  assert.equal(ready.ready, true);
  assert.deepEqual(ready.reasons, []);
});

test('installing Botroom leaves local hosting off unless requested', () => {
  for (const [flag, expected] of [
    ['', '0'],
    ['--with-bot-computers', '1'],
  ] as const) {
    const result = spawnSync(
      bash,
      [
        '-c',
        `source <(sed '$d' "$1"); parse_args --local --yes ${flag}; resolve_config; echo "$BOT_COMPUTERS"`,
        'bash',
        installScript,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), expected);
  }
});

test('configure.sh --docker passes syntax checks on system bash, writes HTTPS Caddy files, locks setup, and cleans managed files in local mode', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-docker-configure-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  for (const shell of ['/bin/bash', bash]) {
    for (const file of [configureScript, bootstrapScript, dockerConfigureScript]) {
      const syntax = spawnSync(shell, ['-n', file], { encoding: 'utf8' });
      assert.equal(syntax.status, 0, `${shell} ${file}: ${syntax.stderr}`);
    }
  }

  const helpRun = spawnSync('/bin/bash', [configureScript, '--docker', '--help'], {
    encoding: 'utf8',
  });
  assert.equal(helpRun.status, 0, helpRun.stderr);
  assert.match(helpRun.stdout, /bash configure\.sh --docker/);
  assert.match(helpRun.stdout, /--lock-setup/);

  const httpsRun = spawnSync(
    '/bin/bash',
    [
      configureScript,
      '--docker',
      '--write-only',
      '--skip-dns-check',
      '--dir',
      dir,
      '--domain',
      'https://Botroom.Example.com/',
      '--email',
      'Owner@Example.com',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(httpsRun.status, 0, httpsRun.stderr);

  const envPath = join(dir, '.env');
  const caddyPath = join(dir, 'Caddyfile');
  const overridePath = join(dir, 'compose.override.yaml');
  const summaryPath = join(dir, 'install-summary.txt');

  assert.equal(statSync(envPath).mode & 0o777, 0o600);
  assert.equal(statSync(summaryPath).mode & 0o777, 0o600);

  const envText = readFileSync(envPath, 'utf8');
  assert.match(envText, /^BOTROOM_PORT=4310$/m);
  assert.match(envText, /^BOTROOM_PUBLIC_ORIGIN=https:\/\/botroom\.example\.com$/m);
  assert.match(envText, /^BOTROOM_CONNECTION_MODE=https$/m);
  assert.match(envText, /^BOTROOM_SETUP_MODE=token$/m);
  assert.match(envText, /^BOTROOM_OWNER_LOGIN=owner@example\.com$/m);
  const authMatch = /^BETTER_AUTH_SECRET=([a-f0-9]{64})$/m.exec(envText);
  const tokenMatch = /^BOTROOM_SETUP_TOKEN=([a-f0-9]{64})$/m.exec(envText);
  assert.ok(authMatch, 'expected 64-hex BETTER_AUTH_SECRET');
  assert.ok(tokenMatch, 'expected 64-hex BOTROOM_SETUP_TOKEN');

  const caddyText = readFileSync(caddyPath, 'utf8');
  assert.match(caddyText, /^# Managed by configure\.sh --docker$/m);
  assert.match(caddyText, /botroom\.example\.com \{/);
  assert.match(caddyText, /header_up -Tailscale-User-Login/);
  assert.match(caddyText, /:14310 \{/);

  const overrideText = readFileSync(overridePath, 'utf8');
  assert.match(overrideText, /^# Managed by configure\.sh --docker$/m);
  assert.match(overrideText, /caddy_data:\/data/);
  assert.match(overrideText, /'443:443'/);

  const summaryText = readFileSync(summaryPath, 'utf8');
  assert.match(summaryText, /https:\/\/botroom\.example\.com/);
  assert.ok(summaryText.includes(tokenMatch[1]!), 'summary should include one-time setup token');
  assert.match(summaryText, /--lock-setup/);

  const lockRun = spawnSync(
    '/bin/bash',
    [configureScript, '--lock-setup', '--write-only', '--dir', dir],
    { encoding: 'utf8' },
  );
  assert.equal(lockRun.status, 0, lockRun.stderr);
  assert.equal(statSync(envPath).mode & 0o777, 0o600);
  const lockedEnv = readFileSync(envPath, 'utf8');
  assert.match(lockedEnv, /^BOTROOM_SETUP_MODE=disabled$/m);
  assert.doesNotMatch(lockedEnv, /^BOTROOM_SETUP_TOKEN=/m);
  assert.ok(
    lockedEnv.includes(`BETTER_AUTH_SECRET=${authMatch[1]}`),
    'BETTER_AUTH_SECRET must stay unchanged when locking setup',
  );

  const localRun = spawnSync(
    '/bin/bash',
    [
      configureScript,
      '--docker',
      '--write-only',
      '--local',
      '--port',
      '4420',
      '--force-env',
      '--dir',
      dir,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(localRun.status, 0, localRun.stderr);
  assert.equal(existsSync(caddyPath), false, 'managed Caddyfile should be removed in local mode');
  assert.equal(
    existsSync(overridePath),
    false,
    'managed compose.override.yaml should be removed in local mode',
  );
  const localEnv = readFileSync(envPath, 'utf8');
  assert.match(localEnv, /^BOTROOM_PORT=4420$/m);
  assert.match(localEnv, /^BOTROOM_CONNECTION_MODE=local$/m);
  assert.match(localEnv, /^BOTROOM_SETUP_MODE=local$/m);
});
