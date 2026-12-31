import assert from 'node:assert/strict';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSocket, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test, { after, before } from 'node:test';
import { promisify } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright-core';

const REPOSITORY = join(import.meta.dirname, '../../..');
const APP = join(REPOSITORY, 'linux/dist/packages/linux-unpacked/botroom-app');
const OWNER = { email: 'owner@example.test', password: 'correct horse battery' };
const WAIT_MS = 15_000;
const SERVER_START_MS = 45_000;

const folder = mkdtempSync(join(tmpdir(), 'botroom-app-test-'));
const opened = join(folder, 'opened');
const environment = {
  ...process.env,
  PATH: `${join(folder, 'bin')}${delimiter}${process.env.PATH}`,
  DBUS_SESSION_BUS_ADDRESS: 'disabled:',
};
const running = new Set<ChildProcess>();

async function freePort() {
  const socket = createSocket().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address() as AddressInfo;
  socket.close();
  return port;
}

async function until<T>(what: string, probe: () => T | Promise<T>, limit = WAIT_MS) {
  const end = Date.now() + limit;
  for (;;) {
    const value = await probe();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Timed out while waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const profileSwitch = (profile: string) => `--user-data-dir=${profile}`;

async function launch(name: string, settings?: object) {
  const profile = join(folder, name);
  if (settings) {
    mkdirSync(profile);
    writeFileSync(join(profile, 'settings.json'), JSON.stringify(settings));
  }
  const port = await freePort();
  const app = spawn(
    APP,
    [
      profileSwitch(profile),
      `--remote-debugging-port=${port}`,
      '--use-fake-device-for-media-stream',
    ],
    {
      env: environment,
      stdio: 'ignore',
    },
  );
  running.add(app);
  const browser: Browser = await until('the app to start', () =>
    chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null),
  );
  const pages = () => browser.contexts().flatMap((context) => context.pages());
  return {
    app,
    pages,
    page: (part: string): Promise<Page> =>
      until(`a window at ${part}`, () => pages().find((page) => page.url().includes(part))),
    command: (argument: string) =>
      promisify(execFile)(APP, [profileSwitch(profile), argument], {
        env: environment,
        timeout: WAIT_MS,
      }),
  };
}

const openedLinks = () =>
  existsSync(opened) ? readFileSync(opened, 'utf8').trim().split('\n') : [];

let server = '';
before(async () => {
  mkdirSync(join(folder, 'bin'));
  const opener = join(folder, 'bin/xdg-open');
  writeFileSync(opener, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${opened}'\n`);
  chmodSync(opener, 0o755);
  const port = await freePort();
  const fixture = spawn(process.execPath, ['web/e2e/fixture-server.mjs'], {
    cwd: REPOSITORY,
    env: { ...process.env, PORT: String(port), FIXTURE_REALAUTH: '1', TMPDIR: folder },
    stdio: 'ignore',
  });
  running.add(fixture);
  server = `http://127.0.0.1:${port}`;
  await until(
    'the test server',
    () =>
      fetch(`${server}/api/access`).then(
        (response) => response.ok,
        () => false,
      ),
    SERVER_START_MS,
  );
});

after(async () => {
  for (const child of running) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    child.kill();
    await once(child, 'exit');
  }
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('a person connects, signs in, follows links, writes to a bot and closes the app', async (t) => {
  const { app, pages, page, command } = await launch('profile');
  let main!: Page;

  await t.test('the first start asks for the server and explains a wrong address', async () => {
    const setup = await page('settings.html');
    await setup.fill('#server', 'http://example.com');
    await setup.click('#connect');
    await setup.getByText('Use an https:// address.').waitFor();
    await setup.fill('#server', server);
    await setup.click('#connect');
    main = await page(server);
    main.setDefaultTimeout(WAIT_MS);
    await main.setViewportSize({ width: 700, height: 900 });
    await main.fill('input[type=email]', OWNER.email);
    await main.fill('input[type=password]', OWNER.password);
    await main.getByRole('button', { name: 'Sign in', exact: true }).click();
    await until('the bot list', () => new URL(main.url()).pathname === '/');
    await main.locator('[data-bot-row]', { hasText: 'DevBot' }).waitFor();
    assert.ok(!pages().some((open) => open.url().includes('settings.html')));
  });

  await t.test('the page gets the short list of actions and nothing else', async () => {
    const found = await main.evaluate(async () => ({
      actions: Object.keys(window.botroomLinux ?? {}).sort(),
      setup: 'botroomSetup' in window,
      node: 'process' in window || 'require' in window,
      push: 'PushManager' in window,
      passkeys: 'PublicKeyCredential' in window,
      notifications: Notification.permission,
      microphone: await navigator.mediaDevices.getUserMedia({ audio: true }).then(
        () => 'allowed',
        (error: Error) => error.name,
      ),
      camera: await navigator.mediaDevices.getUserMedia({ video: true }).then(
        () => 'allowed',
        (error: Error) => error.name,
      ),
      location: await new Promise((resolve) =>
        navigator.geolocation.getCurrentPosition(
          () => resolve('allowed'),
          (error) => resolve(error.code),
        ),
      ),
    }));
    assert.deepEqual(found, {
      actions: ['onOpenPath', 'onWriteMessage', 'setWaiting', 'showWindow'],
      setup: false,
      node: false,
      push: false,
      passkeys: false,
      notifications: 'granted',
      microphone: 'allowed',
      camera: 'NotAllowedError',
      location: 1,
    });
  });

  await t.test('a chat link and the message command keep the page and reach the box', async () => {
    await main.locator('[data-bot-row]', { hasText: 'DevBot' }).click();
    await main.getByPlaceholder('Message DevBot').waitFor();
    const conversation = await until('the conversation', () =>
      /^\/b\/([^/]+)\/c\/([^/]+)$/.exec(new URL(main.url()).pathname),
    );
    await main.evaluate(() => document.body.setAttribute('data-kept', ''));
    await command('botroom://home');
    await until('the bot list', () => new URL(main.url()).pathname === '/');
    await command('--message');
    await main.locator('textarea:focus').waitFor();
    assert.equal(new URL(main.url()).pathname, conversation[0]);
    await command('botroom://home');
    await until('the bot list', () => new URL(main.url()).pathname === '/');
    await command(`botroom://chat/${conversation[1]}/${conversation[2]}`);
    await until('the conversation', () => new URL(main.url()).pathname === conversation[0]);
    assert.equal(await main.evaluate(() => document.body.hasAttribute('data-kept')), true);
  });

  await t.test('other sites leave the app, also through a blank window', async () => {
    const stayed = main.url();
    await main.evaluate(() => {
      window.open('https://example.com/link', '_blank', 'noopener');
      window.open('file:///etc/passwd');
      const blank = window.open('about:blank', '_blank')!;
      blank.opener = null;
      setTimeout(() => blank.location.replace('https://example.com/sign-in'), 100);
    });
    await until('both links', () => openedLinks().length === 2);
    await main.evaluate(() => location.assign('https://example.com/away'));
    await until('the third link', () => openedLinks().length === 3);
    assert.deepEqual(openedLinks().sort(), [
      'https://example.com/away',
      'https://example.com/link',
      'https://example.com/sign-in',
    ]);
    assert.equal(main.url(), stayed);
    await until('the blank window to close', () => pages().length === 1);
  });

  await t.test('a second window of the server gets no actions', async () => {
    await main.evaluate(() => void window.open('/offline.html'));
    const second = await page('/offline.html');
    assert.equal(await second.evaluate(() => typeof window.botroomLinux), 'undefined');
    await second.close();
  });

  await t.test('a link to another server only fills in its address', async () => {
    await command('botroom://connect?server=https://other.example.com');
    const setup = await page('settings.html');
    await setup.getByText('A link asks you to use this server.').waitFor();
    assert.equal(await setup.inputValue('#server'), 'https://other.example.com');
    const saved = JSON.parse(readFileSync(join(folder, 'profile/settings.json'), 'utf8'));
    assert.equal(saved.server, server);
    assert.ok(main.url().startsWith(server));
    await setup.close();
  });

  await t.test('without a tray, closing the window ends the app', async () => {
    const ended = once(app, 'exit');
    await main.evaluate(() => window.close()).catch(() => {});
    assert.deepEqual(await ended, [0, null]);
  });
});

test('a server out of reach shows its address and comes back by itself', async (t) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const { page } = await launch('unreachable', { server: origin });
  const problem = await page('unreachable.html');
  await problem.getByText(origin).waitFor();
  const late = createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end('<title>Back</title>');
  });
  t.after(() => {
    late.closeAllConnections();
    late.close();
  });
  late.listen(port, '127.0.0.1');
  await once(late, 'listening');
  await page(origin);
});
