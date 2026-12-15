import { entersContactDetails } from '../../server/runtime/quote-contact.ts';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { ActResult, ComputerProvider, ProviderInfo } from '../../server/computers/provider.ts';
import type { ComputerAction } from '../../server/computers/records.ts';
import {
  browseDestination,
  browseOutcome,
  browseScript,
} from '../../workers/protocol/computer-browse.ts';
import type { BrowseStep } from '../../workers/protocol/computer-browse.ts';

type PlaywrightPage = {
  isClosed(): boolean;
  close(): Promise<void>;
  url(): string;
  screenshot(options: { type: 'png' }): Promise<Buffer>;
  mouse: {
    click(x: number, y: number, options: { button: 'left' | 'middle' | 'right' }): Promise<void>;
    wheel(dx: number, dy: number): Promise<void>;
  };
  keyboard: {
    press(key: string): Promise<void>;
  };
};

type PlaywrightContext = {
  newPage(): Promise<PlaywrightPage>;
  close(): Promise<void>;
};

type PlaywrightBrowser = {
  newContext(options: Record<string, unknown>): Promise<PlaywrightContext>;
  close(): Promise<void>;
};

type PlaywrightModule = {
  chromium: {
    launch(options: Record<string, unknown>): Promise<PlaywrightBrowser>;
  };
};

const execFileAsync = promisify(execFile);

type AsyncStepFn = new (param: string, body: string) => (page: PlaywrightPage) => Promise<unknown>;
const AsyncFunction: AsyncStepFn = Object.getPrototypeOf(async () => {}).constructor;

function findChromiumExecutable(): string | undefined {
  for (const candidate of [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ]) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return undefined;
}

type MachineSession = {
  info: ProviderInfo;
  home: string;
  context: PlaywrightContext | null;
  page: PlaywrightPage | null;
};

export function createLocalComputerProvider(baseDir: string): ComputerProvider {
  const machines = new Map<string, MachineSession>();
  let browser: PlaywrightBrowser | null = null;
  let seq = 0;

  async function ensureBrowser(): Promise<PlaywrightBrowser> {
    if (!browser) {
      const playwrightName = 'playwright';
      const { chromium } = (await import(playwrightName)) as PlaywrightModule;
      const executablePath = findChromiumExecutable();
      browser = await chromium.launch({
        ...(executablePath ? { executablePath } : {}),
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
    }
    return browser;
  }

  async function ensurePage(session: MachineSession): Promise<PlaywrightPage> {
    if (session.page && !session.page.isClosed()) return session.page;
    const activeBrowser = await ensureBrowser();
    if (!session.context) {
      session.context = await activeBrowser.newContext({
        viewport: { width: 1024, height: 768 },
        locale: 'en-GB',
        timezoneId: 'Europe/London',
        userAgent:
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      });
    }
    session.page = await session.context.newPage();
    return session.page;
  }

  return {
    persistentComputers: true,
    concurrency: 8,
    configured: () => true,
    egressBoundary: () => ({
      grantsOnly: false,
      browserDoor: true,
      publicBrowsing: true,
      publicWeb: true,
    }),
    async list({ labels }) {
      const wanted = Object.entries(labels ?? {});
      return [...machines.values()]
        .map((m) => m.info)
        .filter((info) => wanted.every(([k, v]) => info.labels[k] === v));
    },
    async create({ labels }) {
      seq += 1;
      const id = `local-bench-vm-${seq}`;
      const home = join(baseDir, id);
      await mkdir(home, { recursive: true });
      const cleanLabels: Record<string, string> = {};
      for (const [k, v] of Object.entries(labels ?? {})) if (v !== undefined) cleanLabels[k] = v;
      const info: ProviderInfo = {
        id,
        state: 'running',
        labels: cleanLabels,
        home,
        startedAt: Date.now(),
      };
      machines.set(id, { info, home, context: null, page: null });
      return info;
    },
    async inspect(id) {
      return id ? (machines.get(id)?.info ?? null) : null;
    },
    async validate() {
      return { ready: true };
    },
    async setTimeout() {},
    async resume(id) {
      const session = id ? machines.get(id) : null;
      if (!session) return null;
      session.info = { ...session.info, state: 'running' };
      return session.info;
    },
    async pause(id) {
      const session = id ? machines.get(id) : null;
      if (session) session.info = { ...session.info, state: 'paused' };
    },
    async snapshot(id) {
      return { id: `${id ?? 'vm'}-snap` };
    },
    async listSnapshots() {
      return [];
    },
    async act(id, action: ComputerAction): Promise<ActResult> {
      const session = (id ? machines.get(id) : null) ?? [...machines.values()][0];
      if (!session) return { ok: false, error: 'computer_not_found' };
      if (
        entersContactDetails(action) ||
        action.type === 'type' ||
        (action.type === 'browse' && action.op === 'secret_fill')
      )
        return {
          ok: false,
          error: 'Contact details are unavailable in benchmarks. Try another provider.',
        };
      await mkdir(session.home, { recursive: true });
      if (action.type === 'shell') {
        try {
          const { stdout, stderr } = await execFileAsync(
            'bwrap',
            [
              '--unshare-all',
              '--die-with-parent',
              '--ro-bind',
              '/usr',
              '/usr',
              '--symlink',
              'usr/bin',
              '/bin',
              '--symlink',
              'usr/lib',
              '/lib',
              '--symlink',
              'usr/lib',
              '/lib64',
              '--proc',
              '/proc',
              '--dev',
              '/dev',
              '--tmpfs',
              '/tmp',
              '--bind',
              session.home,
              '/work',
              '--chdir',
              '/work',
              '--',
              '/bin/bash',
              '--noprofile',
              '--norc',
              '-c',
              action.command,
            ],
            {
              cwd: session.home,
              timeout: Math.min(action.timeoutMs || 30_000, 30_000),
              maxBuffer: 2 * 1024 * 1024,
              env: {
                HOME: '/work',
                PATH: '/usr/bin:/bin',
              },
            },
          );
          return {
            ok: true,
            exitCode: 0,
            stdout: String(stdout).slice(0, 16_000),
            stderr: String(stderr).slice(0, 4_000),
          };
        } catch (error) {
          const err = error as {
            code?: number | string;
            stdout?: string;
            stderr?: string;
            message?: string;
          };
          return {
            ok: false,
            exitCode: typeof err.code === 'number' ? err.code : 1,
            stdout: String(err.stdout ?? '').slice(0, 16_000),
            stderr: String(err.stderr ?? err.message ?? 'shell_failed').slice(0, 4_000),
          };
        }
      }
      if (action.type === 'screenshot') {
        const active = await ensurePage(session);
        const buf = await active.screenshot({ type: 'png' });
        return { ok: true, mimeType: 'image/png', data: buf.toString('base64') };
      }
      if (action.type === 'click') {
        const active = await ensurePage(session);
        await active.mouse.click(action.x, action.y, { button: action.button });
        return { ok: true, url: active.url() };
      }
      if (action.type === 'press') {
        const active = await ensurePage(session);
        await active.keyboard.press(action.keys.join('+'));
        return { ok: true, url: active.url() };
      }
      if (action.type === 'scroll') {
        const active = await ensurePage(session);
        const delta = (action.direction === 'down' ? 1 : -1) * action.ticks * 120;
        await active.mouse.wheel(0, delta);
        return { ok: true, url: active.url() };
      }
      if (action.type === 'browse') {
        if (action.op === 'open') {
          try {
            browseDestination(action.url);
          } catch (error) {
            return {
              ok: false,
              op: 'open',
              error: error instanceof Error ? error.message : 'browse_denied',
            };
          }
        }
        try {
          const active = await ensurePage(session);
          const step: BrowseStep = { ...action, frameMs: 0 };
          const script = browseScript(step);
          const raw = await new AsyncFunction('page', script)(active);
          const envelope = JSON.stringify({
            ok: true,
            isError: false,
            text: typeof raw === 'string' ? raw : '',
            value: typeof raw === 'string' ? raw : raw,
          });
          return browseOutcome({ op: action.op }, envelope) as ActResult;
        } catch (error) {
          const envelope = JSON.stringify({
            ok: false,
            isError: true,
            text: error instanceof Error ? error.message : String(error),
            error: { message: error instanceof Error ? error.message : String(error) },
          });
          return browseOutcome({ op: action.op }, envelope) as ActResult;
        }
      }
      return { ok: false, error: 'unsupported_action' };
    },
    async close() {
      for (const session of machines.values()) {
        if (session.page && !session.page.isClosed()) await session.page.close().catch(() => {});
        if (session.context) await session.context.close().catch(() => {});
      }
      machines.clear();
      if (browser) await browser.close().catch(() => {});
      browser = null;
    },
  };
}
