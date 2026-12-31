import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeTheme,
  session,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import { ask } from './ask.ts';
import { MESSAGE_COMMAND, PAGE_ORIGIN, type Outcome, type SetupState } from './bridge.ts';
import { conversationIn, linkIn, parseLink } from './links.ts';
import { originOf } from './permissions.ts';
import { parseServerAddress } from './server-address.ts';
import { checkServer } from './server-check.ts';
import { readSettings, writeSettings } from './settings.ts';
import { pageUrl, registerPageScheme, servePages } from './setup-pages.ts';
import { createTray, trayIsVisible } from './tray.ts';
import { applyNavigation, applyPermissions } from './web-policy.ts';

const APP_ID = 'xyz.planetaryescape.Botroom';
const RETRY_MS = 10_000;
const CRASH_PAUSE_MS = 1_000;
const ABORTED = -3;
const PICKS_KEYS = !process.env.HYPRLAND_INSTANCE_SIGNATURE;

app.setDesktopName(`${APP_ID}.desktop`);
if (!app.commandLine.hasSwitch('user-data-dir'))
  app.setPath('userData', join(app.getPath('appData'), APP_ID));
registerPageScheme();

const settingsFile = join(app.getPath('userData'), 'settings.json');
let settings = readSettings(settingsFile);
let main: BrowserWindow | null = null;
let setup: BrowserWindow | null = null;
let tray: ReturnType<typeof createTray> | null = null;
let proposed: string | null = null;
let unreachable: { path: string } | null = null;
let arriving = false;
let quitting = false;

const windowOptions = () => ({
  icon: join(import.meta.dirname, 'icon.png'),
  backgroundColor: nativeTheme.shouldUseDarkColors ? '#0a0a0a' : '#fafafa',
  webPreferences: {
    preload: join(import.meta.dirname, 'preload.cjs'),
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    backgroundThrottling: false,
    disableBlinkFeatures: 'PushMessaging,WebAuth',
  },
});

function save(next: Partial<typeof settings>) {
  settings = { ...settings, ...next };
  writeSettings(settingsFile, settings);
  setup?.webContents.send('setup:changed');
}

function reveal(window: BrowserWindow) {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

const pathOf = (url: string) => {
  const { origin, pathname, search, hash } = new URL(url);
  return origin === settings.server ? pathname + search + hash : '/';
};

function showUnreachable(path: string) {
  if (unreachable) return;
  unreachable = { path };
  tray?.setWaiting(0);
  void main?.loadURL(pageUrl('unreachable'));
}

async function retry() {
  const { server } = settings;
  if (!unreachable || !server) return;
  const reply = await ask(`${server}/api/access`);
  if (!unreachable || server !== settings.server) return;
  if (reply.kind === 'answer' && reply.status < 500) load(unreachable.path);
}

function load(path: string) {
  unreachable = null;
  arriving = true;
  void main?.loadURL(settings.server + path).catch(() => {});
}

function createMain() {
  const window = new BrowserWindow({ ...windowOptions(), width: 1200, height: 800, minWidth: 360 });
  const { webContents } = window;
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    void trayIsVisible().then((visible) => (visible ? window.hide() : app.quit()));
  });
  window.on('closed', () => {
    main = null;
  });
  webContents.on('did-fail-load', (_event, code, _reason, url, isMainFrame) => {
    if (isMainFrame && code !== ABORTED && originOf(url) === settings.server)
      showUnreachable(pathOf(url));
  });
  webContents.on('did-navigate', (_event, url, status) => {
    if (originOf(url) !== settings.server) return;
    arriving = false;
    tray?.setWaiting(0);
    if (status >= 500) showUnreachable(pathOf(url));
  });
  webContents.on('will-redirect', (event) => {
    if (arriving && event.isMainFrame && originOf(event.url) !== settings.server)
      showUnreachable('/');
  });
  webContents.on('render-process-gone', (_event, { reason }) => {
    if (reason === 'clean-exit') return;
    const path = pathOf(webContents.getURL());
    setTimeout(() => quitting || showUnreachable(path), CRASH_PAUSE_MS);
  });
  webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    const conversation = isMainFrame ? conversationIn(url, settings.server) : null;
    if (conversation && conversation !== settings.conversation) save({ conversation });
  });
  return window;
}

function openMain(path?: string) {
  if (!settings.server) return openSetup();
  if (!main) {
    main = createMain();
    load(path ?? '/');
    return;
  }
  reveal(main);
  if (path === undefined) return;
  if (unreachable) unreachable = { path };
  else if (!arriving && originOf(main.webContents.getURL()) === settings.server)
    main.webContents.send('open-path', path);
  else load(path);
}

function openSetup(server: string | null = null) {
  proposed = server;
  if (setup) {
    setup.webContents.send('setup:changed');
    reveal(setup);
    return;
  }
  setup = new BrowserWindow({
    ...windowOptions(),
    title: 'Botroom settings',
    width: 480,
    height: settings.server ? (PICKS_KEYS ? 520 : 400) : 300,
    resizable: false,
  });
  setup.on('closed', () => {
    setup = null;
    proposed = null;
  });
  void setup.loadURL(pageUrl('settings'));
}

function messageBot() {
  openMain();
  const page = main?.webContents;
  if (!page || unreachable) return;
  const send = () => page.send('write-message', settings.conversation);
  if (arriving) page.once('dom-ready', send);
  else send();
}

function openLink(raw: string) {
  const link = parseLink(raw);
  if (link?.kind === 'path') openMain(link.path);
  else if (link && link.server !== settings.server) openSetup(link.server);
  else openMain();
}

function handleCommand(argv: readonly string[]) {
  const link = linkIn(argv);
  if (link) openLink(link);
  else if (argv.includes('--message')) messageBot();
  else openMain();
}

function useShortcut(keys: string | null): boolean {
  globalShortcut.unregisterAll();
  if (!keys) return true;
  try {
    return globalShortcut.register(keys, messageBot);
  } catch {
    return false;
  }
}

async function connect(typed: string): Promise<Outcome> {
  const address = parseServerAddress(typed);
  if (!address.ok) return address;
  const check = await checkServer(address.origin, ask);
  if (!check.ok) return check;
  const moved = address.origin !== settings.server;
  proposed = null;
  save({ server: address.origin, ...(moved ? { conversation: null } : {}) });
  if (main && (moved || unreachable)) load('/sign-in');
  openMain('/sign-in');
  if (moved) setup?.close();
  return { ok: true };
}

function setShortcut(keys: string | null): Outcome {
  if (!useShortcut(keys)) {
    useShortcut(settings.shortcut);
    return { ok: false, message: `${keys} did not work. Try other keys, or use the command.` };
  }
  save({ shortcut: keys });
  return { ok: true };
}

const fromSetupPage = (event: IpcMainEvent | IpcMainInvokeEvent) =>
  originOf(event.senderFrame?.url) === PAGE_ORIGIN;
const fromServerPage = (event: IpcMainEvent) =>
  main !== null &&
  event.sender === main.webContents &&
  event.senderFrame === main.webContents.mainFrame &&
  originOf(event.senderFrame?.url) === settings.server;

function answerPages() {
  const setupOnly =
    <T, R>(answer: (value: T) => R) =>
    (event: IpcMainInvokeEvent, value: T) => {
      if (!fromSetupPage(event)) throw new Error('This page cannot change the app.');
      return answer(value);
    };
  ipcMain.handle(
    'setup:state',
    setupOnly((): SetupState => ({
      server: settings.server,
      proposed,
      shortcut: settings.shortcut,
      command: MESSAGE_COMMAND,
      picksKeys: PICKS_KEYS,
    })),
  );
  ipcMain.handle(
    'setup:connect',
    setupOnly((address: unknown) => connect(String(address))),
  );
  ipcMain.handle(
    'setup:shortcut',
    setupOnly((keys: unknown) => setShortcut(typeof keys === 'string' && keys ? keys : null)),
  );
  ipcMain.on('setup:retry', (event) => {
    if (fromSetupPage(event)) void retry();
  });
  ipcMain.on('setup:open', (event) => {
    if (fromSetupPage(event)) openSetup();
  });
  ipcMain.on('page:waiting', (event, count: unknown) => {
    if (fromServerPage(event) && Number.isSafeInteger(count) && (count as number) >= 0)
      tray?.setWaiting(count as number);
  });
  ipcMain.on('page:show', (event) => {
    if (fromServerPage(event) && main) reveal(main);
  });
}

function setMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Botroom',
        submenu: [
          { role: 'reload' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomIn', accelerator: 'CmdOrCtrl+=' },
          { role: 'zoomOut' },
          { role: 'togglefullscreen' },
          { role: 'toggleDevTools' },
          { role: 'close' },
          { role: 'quit', accelerator: 'CmdOrCtrl+Q' },
        ],
      },
    ]),
  );
  app.on('browser-window-created', (_event, window) => window.setMenuBarVisibility(false));
}

function start() {
  const policy = {
    server: () => settings.server,
    isMainWindow: (contents: Electron.WebContents) => contents === main?.webContents,
    openLink,
  };
  applyNavigation(policy);
  applyPermissions(session.defaultSession, policy);
  servePages(join(import.meta.dirname, 'pages'));
  answerPages();
  setMenu();
  tray = createTray(import.meta.dirname, {
    open: () => openMain(),
    message: messageBot,
    settings: () => openSetup(),
    quit: () => app.quit(),
  });
  useShortcut(settings.shortcut);
  setInterval(() => void retry(), RETRY_MS);
  handleCommand(process.argv);
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', (_event, argv) => handleCommand(argv));
  app.on('before-quit', () => {
    quitting = true;
  });
  void app.whenReady().then(start);
} else {
  app.quit();
}
