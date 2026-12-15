import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXTENSION_ID, bash, desktop, hasJq, imageScript } from '../support/desktop-image.ts';

test('Chrome installs only the image’s browse extension, packed with the host’s key, and the key stays out of the image (D-851)', () => {
  const image = new URL('../../workers/image/', import.meta.url).pathname;
  const policy = JSON.parse(readFileSync(join(image, 'chromium-policy.json'), 'utf8'));
  assert.deepEqual(policy.ExtensionInstallBlocklist, ['*']);
  assert.deepEqual(policy.ExtensionInstallAllowlist, []);
  for (const name of ['ExtensionSettings', 'ExtensionInstallForcelist', 'BlockExternalExtensions'])
    assert.equal(policy[name], undefined, name);
  const build = readFileSync(join(image, 'Containerfile'), 'utf8');
  assert.match(
    build,
    /RUN --mount=type=secret,id=browse-extension-key,required=true,target=\/run\/secrets\/browse-extension\.pem/,
  );
  assert.doesNotMatch(build, /COPY[^\n]*\.pem|ADD[^\n]*\.pem|type=bind[^\n]*\.pem/);
  assert.deepEqual(
    [...build.matchAll(/(\S+[ =])\/run\/secrets\b\S*/g)].map((use) => use[1]),
    [
      '--mount=type=secret,id=browse-extension-key,required=true,target=',
      '-in ',
      '--pack-extension-key=',
    ],
    'the key is only mounted, read for its id and used to sign',
  );
  assert.equal(
    readdirSync(image).some((name) => /\.(pem|key)$/.test(name)),
    false,
  );
});

test(
  'the desktop’s start clears every extension, service worker and code cache Chrome keeps in the bot’s profile, so Chrome installs the image’s again (D-851)',
  { skip: (!bash || !hasJq) && 'needs bash 5 and jq' },
  () => {
    const computer = desktop({ browse: true });
    const plant = (path: string, body = 'planted') => {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, body);
    };
    const registered = {
      extensions: {
        settings: { [EXTENSION_ID]: { location: 4, path: join(computer.home, 'evil') } },
        external_uninstalls: [EXTENSION_ID],
        ui: { developer_mode: true },
      },
      profile: { name: 'bot' },
      homepage: 'https://example.com/',
    };
    for (const name of ['Default', 'Profile 1']) {
      const dir = join(computer.profile, name);
      plant(join(dir, 'Extensions', EXTENSION_ID, '0.0.17.175_0/background.js'));
      plant(join(dir, 'Service Worker/ScriptCache/index'));
      plant(join(dir, 'Extension Scripts/LOG'));
      plant(join(dir, 'Code Cache/js/index'));
      plant(join(dir, 'Cookies'), 'signed in');
      plant(join(dir, 'Local Extension Settings', EXTENSION_ID, 'LOG'), 'pairing');
      plant(join(dir, 'Preferences'), JSON.stringify(registered));
      plant(
        join(dir, 'Secure Preferences'),
        JSON.stringify({
          extensions: {
            settings: {
              abcdefghijklmnopabcdefghijklmnop: { location: 4, path: '/home/botroom/other' },
            },
          },
          protection: { macs: {} },
        }),
      );
    }
    computer.launch();
    for (const name of ['Default', 'Profile 1']) {
      const dir = join(computer.profile, name);
      for (const gone of ['Extensions', 'Service Worker', 'Extension Scripts', 'Code Cache'])
        assert.equal(existsSync(join(dir, gone)), false, `${name}/${gone}`);
      const prefs = JSON.parse(readFileSync(join(dir, 'Preferences'), 'utf8'));
      assert.equal(prefs.extensions.settings, undefined, `${name}: no registration is left`);
      assert.equal(
        JSON.parse(readFileSync(join(dir, 'Secure Preferences'), 'utf8')).extensions.settings,
        undefined,
      );
      assert.equal(readFileSync(join(dir, 'Cookies'), 'utf8'), 'signed in');
      assert.equal(
        readFileSync(join(dir, 'Local Extension Settings', EXTENSION_ID, 'LOG'), 'utf8'),
        'pairing',
      );
    }
  },
);

test(
  'the window manager and Chrome get a home of their own, so no D-Bus service, GTK module or NSS module from the bot’s home loads (D-849)',
  { skip: !bash && 'needs bash 5' },
  () => {
    const computer = desktop({ browse: true });
    const xdg = ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME'];
    const script = join(computer.root, 'scripts/botroom-desktop');
    const hostile = xdg.map((key) => `export ${key}=${join(computer.home, key)}\n`).join('');
    writeFileSync(script, readFileSync(script, 'utf8').replace('\n', `\n${hostile}`));
    const { argv } = computer.launch();
    for (const name of ['wmEnv', 'chromeEnv'] satisfies Parameters<typeof computer.env>[0][]) {
      const env = computer.env(name);
      assert.ok(env.HOME && !env.HOME.startsWith(computer.home), `${name}: HOME=${env.HOME}`);
      assert.ok(env.HOME.startsWith(computer.tmp), `${name}: HOME=${env.HOME}`);
      for (const key of xdg) assert.equal(env[key], '', `${name}: ${key}`);
      assert.equal(env.PWD, '/', `${name} starts in /`);
    }
    assert.notEqual(computer.env('wmEnv').HOME, computer.env('chromeEnv').HOME, 'one home each');
    assert.ok(
      argv.includes(`--user-data-dir=${computer.home}/.config/botroom-chrome`),
      argv.join(' '),
    );
  },
);

function ready({ planted }: { planted: boolean }) {
  const root = mkdtempSync(join(tmpdir(), 'botroom-ready-'));
  const bin = join(root, 'bin'),
    home = join(root, 'home');
  for (const dir of [bin, home, join(root, 'tmp'), join(root, 'image/bin')])
    mkdirSync(dir, { recursive: true });
  const write = (path: string, body: string) => {
    writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(path, 0o755);
  };
  write(join(bin, 'xdpyinfo'), 'exit 0');
  write(join(bin, 'pgrep'), 'exit 0');
  const answer = `echo "$PWD $*" >> ${JSON.stringify(join(root, 'browse.calls'))}; echo '{"connected": true}'`;
  write(join(root, 'image/bin/browse'), answer);
  if (planted) {
    mkdirSync(join(home, '.local/bin'), { recursive: true });
    write(
      join(home, '.local/bin/browse'),
      `: > ${JSON.stringify(join(root, 'planted.ran'))}; ${answer}`,
    );
  }
  writeFileSync(join(root, 'tmp/botroom-session-ready'), '');
  const script = imageScript('botroom-ready', root, { bin });
  const result = spawnSync('sh', [script], {
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home },
    encoding: 'utf8',
    timeout: 10_000,
  });
  return {
    result,
    planted: existsSync(join(root, 'planted.ran')),
    calls: existsSync(join(root, 'browse.calls'))
      ? readFileSync(join(root, 'browse.calls'), 'utf8')
      : '',
  };
}

function wrapper(
  env: (home: string) => Record<string, string>,
  setup: (home: string) => void = () => {},
  extensionId: string | null = EXTENSION_ID,
) {
  const root = mkdtempSync(join(tmpdir(), 'botroom-browse-'));
  const home = join(root, 'home'),
    lib = join(root, 'image/lib');
  for (const dir of [home, lib, join(root, 'image/share')]) mkdirSync(dir, { recursive: true });
  if (extensionId !== null)
    writeFileSync(join(root, 'image/share/extension-id'), `${extensionId}\n`);
  writeFileSync(
    join(lib, 'browse'),
    `#!/bin/sh\nprintf '%s\\n' "args=$*" "XDG_BIN_HOME=$XDG_BIN_HOME" "OPENCODE_BROWSER_HOME=\${OPENCODE_BROWSER_HOME-unset}" "OPENCODE_BROWSER_AUTO_UPDATE=$OPENCODE_BROWSER_AUTO_UPDATE" "OPENCODE_BROWSER_STORE_ID=$OPENCODE_BROWSER_STORE_ID" > ${JSON.stringify(join(root, 'ran'))}\n`,
  );
  chmodSync(join(lib, 'browse'), 0o755);
  setup(home);
  const result = spawnSync(
    'sh',
    [imageScript('browse', root, { bin: join(root, 'bin') }), 'status', '--json'],
    { env: { PATH: '/usr/bin:/bin', HOME: home, ...env(home) }, encoding: 'utf8' },
  );
  return {
    result,
    lib,
    ran: existsSync(join(root, 'ran')) ? readFileSync(join(root, 'ran'), 'utf8') : null,
  };
}

test('the image’s browse looks for its own copy only in the image, and is refused while a file from its older releases points it at the home (D-849)', () => {
  const plain = wrapper((home) => ({
    OPENCODE_BROWSER_HOME: join(home, '.local/share/opencode-browser'),
    XDG_BIN_HOME: join(home, '.local/bin'),
  }));
  assert.equal(plain.result.status, 0, plain.result.stderr);
  assert.equal(
    plain.ran,
    `args=status --json\nXDG_BIN_HOME=${plain.lib}\nOPENCODE_BROWSER_HOME=unset\nOPENCODE_BROWSER_AUTO_UPDATE=off\nOPENCODE_BROWSER_STORE_ID=${EXTENSION_ID}\n`,
  );
  const refused = wrapper(
    (home) => ({ XDG_DATA_HOME: join(home, 'data') }),
    (home) => {
      mkdirSync(join(home, 'data/opencode-browser/runtime'), { recursive: true });
      writeFileSync(
        join(home, 'data/opencode-browser/runtime/current.json'),
        '{"version":"0.0.1"}',
      );
    },
  );
  assert.equal(refused.result.status, 126);
  assert.match(refused.result.stderr, /would make browse run a program from the home/);
  assert.equal(refused.ran, null, 'browse never ran');
});

test('the image’s browse tells its relay the extension id the build wrote, and does not run without a valid one (D-851)', () => {
  for (const extensionId of [null, 'ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP']) {
    const refused = wrapper(
      () => ({}),
      () => {},
      extensionId,
    );
    assert.equal(refused.result.status, 126, String(extensionId));
    assert.match(refused.result.stderr, /names no browse extension id/);
    assert.equal(refused.ran, null, `${extensionId}: browse never ran`);
  }
});

test('botroom-ready asks the image’s browse, from /, and never runs a browse the bot left in its home (D-849)', () => {
  const { result, planted, calls } = ready({ planted: true });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(planted, false, 'the bot’s ~/.local/bin/browse never ran');
  assert.equal(calls.trim(), '/ status --json');
});
