import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { NO_HELLO, REFUSAL, bash, desktop as machine } from '../support/desktop-image.ts';

const QUIET = [
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--no-pings',
  '--disable-domain-reliability',
  '--optimization-guide-manifest-override=/etc/opt/chrome/botroom-model-manifest.json',
  '--disable-features=NetworkTimeServiceQuerying,AimEnabled',
  '--enable-features=SkipListAccountsWithoutGaiaCookies',
  '--force-fieldtrials=DesktopSessionDuration/Botroom',
  '--force-fieldtrial-params=DesktopSessionDuration.Botroom:inactivity_timeout/52560000',
];

test(
  'Google Chrome starts with its background requests off, through the browser door, with its own profile and its own sandbox (D-380)',
  { skip: !bash && 'needs bash 5' },
  () => {
    const computer = machine({ browse: true, planted: true });
    const { argv } = computer.launch();
    assert.equal(computer.read('planted'), '', 'the bot’s ~/.local/bin/browse never ran');
    const calls = computer.read('browse').trim().split('\n');
    assert.ok(
      calls.some((call) => call.startsWith('pair ')),
      calls.join(' | '),
    );
    for (const call of calls) assert.match(call, /\(PWD=\/\)$/, call);
    const commands = computer
      .read('pipe')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    for (const method of ['Browser.getVersion', 'Target.setDiscoverTargets'])
      assert.ok(
        commands.some((command) => command.method === method),
        method,
      );
    assert.ok(
      !commands.some(({ method }) => method.startsWith('Extensions.')),
      commands.map(({ method }) => method).join(' '),
    );
    for (const flag of QUIET) assert.ok(argv.includes(flag), flag);
    for (const name of [
      '--enable-features=',
      '--disable-features=',
      '--force-fieldtrials=',
      '--force-fieldtrial-params=',
    ])
      assert.equal(argv.filter((a) => a.startsWith(name)).length, 1, `one ${name}`);
    assert.ok(argv.includes('--proxy-server=http://10.89.0.2:3129'));
    assert.ok(argv.includes(`--user-data-dir=${computer.home}/.config/botroom-chrome`));
    assert.ok(!argv.some((a) => /^--(load-extension|disable-extensions-except)=/.test(a)));
    assert.ok(!argv.includes('--no-sandbox'));
    assert.equal(computer.read('sandbox'), '');
  },
);

test(
  'a Chrome that refuses its sandbox is recorded with its own words and started once more with --no-sandbox, keeping its other flags (D-380)',
  { skip: !bash && 'needs bash 5' },
  () => {
    for (const [sandbox, words] of [
      ['refused', REFUSAL],
      ['no_hello', NO_HELLO],
    ] satisfies ['refused' | 'no_hello', string][]) {
      const computer = machine({ browse: true, sandbox });
      const { argv, stderr } = computer.launch();
      const starts = computer.read('starts').trim().split('\n');
      assert.deepEqual(
        starts.map((start) => start.split(' ').includes('--no-sandbox')),
        [false, true],
        sandbox,
      );
      assert.equal(computer.read('sandbox'), `refused\n${words}\n`, sandbox);
      assert.match(stderr, /Chrome refused its sandbox, so it starts again with --no-sandbox/);
      for (const flag of [
        ...QUIET,
        '--proxy-server=http://10.89.0.2:3129',
        `--user-data-dir=${computer.home}/.config/botroom-chrome`,
      ])
        assert.ok(argv.includes(flag), flag);
    }
  },
);

test(
  'any other early exit keeps the sandbox: Chrome is not started without it and nothing is recorded (D-380)',
  { skip: !bash && 'needs bash 5' },
  () => {
    const computer = machine({ browse: false, sandbox: 'other' });
    computer.launch();
    const starts = computer.read('starts').trim().split('\n');
    assert.equal(starts.length, 1);
    assert.ok(!starts[0]!.split(' ').includes('--no-sandbox'), starts[0]!);
    assert.equal(computer.read('sandbox'), '');
  },
);

test(
  'Chrome that exits is started again on the same profile and the restart is recorded (D-1090)',
  { skip: !bash && 'needs bash 5' },
  () => {
    const computer = machine({ browse: false, crashes: 1 });
    const { stderr } = computer.launch();
    const starts = computer.read('starts').trim().split('\n');
    assert.equal(starts.length, 2);
    const profile = (line: string) =>
      line.split(' ').find((flag) => flag.startsWith('--user-data-dir='));
    assert.equal(profile(starts[0]!), `--user-data-dir=${computer.profile}`);
    assert.equal(profile(starts[1]!), profile(starts[0]!));
    assert.match(computer.read('restarts'), /^\d{10,}\n$/);
    assert.match(stderr, /Chrome exited, so it starts again in 1s on the same profile/);
  },
);

test(
  'a restarted Chrome reuses the pairing: no second code is minted and the session is made again (D-1090)',
  { skip: !bash && 'needs bash 5' },
  () => {
    const computer = machine({ crashes: 1 });
    computer.launch();
    assert.equal(computer.read('starts').trim().split('\n').length, 2);
    const calls = computer.read('browse').trim().split('\n');
    assert.equal(calls.filter((call) => call.startsWith('pair ')).length, 1);
    assert.equal(calls.filter((call) => call.startsWith('session new botroom')).length, 2);
    assert.match(computer.read('restarts'), /^\d{10,}\n$/);
  },
);

test(
  'the first start copies an older Chromium profile once, without its caches and locks, and keeps the old one',
  { skip: !bash && 'needs bash 5' },
  () => {
    const computer = machine({ browse: false });
    const old = join(computer.home, '.config/botroom-browser'),
      next = join(computer.home, '.config/botroom-chrome');
    mkdirSync(join(old, 'Default/Cache'), { recursive: true });
    mkdirSync(join(old, 'Default/Local Storage'), { recursive: true });
    writeFileSync(join(old, 'Default/Cookies'), 'signed in');
    writeFileSync(join(old, 'Default/Local Storage/leveldb'), 'kept');
    writeFileSync(join(old, 'Default/Cache/data'), 'cache');
    symlinkSync('botroom-computer-79', join(old, 'SingletonLock'));
    const { stderr } = computer.launch();
    assert.match(stderr, /copied the Chromium profile/);
    assert.equal(readFileSync(join(next, 'Default/Cookies'), 'utf8'), 'signed in');
    assert.equal(readFileSync(join(next, 'Default/Local Storage/leveldb'), 'utf8'), 'kept');
    assert.ok(!existsSync(join(next, 'Default/Cache')), 'no cache');
    assert.throws(() => lstatSync(join(next, 'SingletonLock')), /ENOENT/, 'no lock');
    assert.equal(
      readFileSync(join(old, 'Default/Cookies'), 'utf8'),
      'signed in',
      'the old profile is kept',
    );
    writeFileSync(join(old, 'Default/Cookies'), 'older');
    assert.doesNotMatch(computer.launch().stderr, /copied/);
    assert.equal(readFileSync(join(next, 'Default/Cookies'), 'utf8'), 'signed in');
  },
);
