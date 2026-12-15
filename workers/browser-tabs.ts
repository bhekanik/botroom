import { accessSync, constants } from 'node:fs';
import { get as httpGet } from 'node:http';
import { homedir, platform } from 'node:os';
import {
  TAB_BROWSERS,
  matchTabs,
  metadataFromTabs,
  tabsScript,
  validateTabsJob,
} from './protocol/browser-tabs.ts';
import { runProcess, sanitizedEnv } from './process.ts';

export type TabsBrowserState = 'read' | 'not_running' | 'not_allowed' | 'failed';
type BrowserRead = { state: TabsBrowserState; tabs?: unknown[] };
type TabsAnswer = { running?: unknown; tabs?: unknown } | null | undefined;
export type TabsJobRequest = {
  deadline: number;
  hosts?: unknown;
  browser?: unknown;
  mode?: unknown;
};
export type TabsReadOptions = {
  run?: typeof runProcess;
  signal?: AbortSignal;
  deadline?: number;
  available?: () => boolean;
};
export type TabsCompletion = { exitCode: number; output: string };

const OSASCRIPT = '/usr/bin/osascript';
const READ_BYTES = 4 * 1024 * 1024;
const NOT_ALLOWED = /-1743|not authorized/i;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function configuredCdpUrl(
  raw: string | undefined = process.env.BOTROOM_BROWSER_CDP_URL,
): string | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (
      parsed.protocol !== 'http:' ||
      parsed.username ||
      parsed.password ||
      !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
    )
      return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function hasOsascript(): boolean {
  if (platform() !== 'darwin') return false;
  try {
    accessSync(OSASCRIPT, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function canReadTabs() {
  return hasOsascript() || configuredCdpUrl() !== null;
}

function readChromeCdp(baseUrl: string, deadline: number): Promise<BrowserRead> {
  return new Promise((done) => {
    const timeout = Math.max(500, Math.min(10_000, deadline - Date.now()));
    const req = httpGet(`${baseUrl}/json/list`, { timeout }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        done({ state: 'not_running' });
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total <= READ_BYTES) chunks.push(chunk);
      });
      res.on('end', () => {
        if (total > READ_BYTES) {
          done({ state: 'failed' });
          return;
        }
        try {
          const items = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!Array.isArray(items)) {
            done({ state: 'failed' });
            return;
          }
          const tabs = items
            .filter(
              (item) =>
                item &&
                typeof item === 'object' &&
                item.type === 'page' &&
                typeof item.url === 'string',
            )
            .map((item) => ({
              url: item.url,
              title: typeof item.title === 'string' ? item.title : '',
            }));
          done({ state: 'read', tabs });
        } catch {
          done({ state: 'failed' });
        }
      });
    });
    req.on('timeout', () => {
      req.destroy();
      done({ state: 'not_running' });
    });
    req.on('error', () => done({ state: 'not_running' }));
  });
}

async function readBrowser(
  browser: string,
  {
    run,
    signal,
    deadline,
  }: Required<Pick<TabsReadOptions, 'run' | 'deadline'>> & Pick<TabsReadOptions, 'signal'>,
): Promise<BrowserRead> {
  const result = await run(OSASCRIPT, ['-l', 'JavaScript', '-e', tabsScript(browser)], {
    cwd: homedir(),
    env: { ...sanitizedEnv(), HOME: homedir() },
    signal,
    deadline,
    outputLimit: READ_BYTES,
  });
  if (result.exitCode !== 0 || result.reason)
    return { state: NOT_ALLOWED.test(result.stderr) ? 'not_allowed' : 'failed' };
  let answer: TabsAnswer;
  try {
    answer = JSON.parse(result.stdout);
  } catch {
    return { state: 'failed' };
  }
  if (result.truncated || !Array.isArray(answer?.tabs)) return { state: 'failed' };
  return answer.running === false ? { state: 'not_running' } : { state: 'read', tabs: answer.tabs };
}

export async function readTabs(
  job: TabsJobRequest,
  {
    run = runProcess,
    signal,
    deadline = job.deadline,
    available = canReadTabs,
  }: TabsReadOptions = {},
): Promise<TabsCompletion> {
  const { hosts, browser, mode } = validateTabsJob(job);
  if (!available())
    throw new Error(
      'This computer does not support reading browser tabs (requires macOS or BOTROOM_BROWSER_CDP_URL).',
    );
  const cdpUrl = !hasOsascript() ? configuredCdpUrl() : null;
  const names = browser ? [browser] : Object.keys(TAB_BROWSERS);
  const browsers: Record<string, TabsBrowserState> = {},
    all: unknown[] = [];
  for (const name of names) {
    const read = cdpUrl
      ? name === 'chrome'
        ? await readChromeCdp(cdpUrl, deadline)
        : { state: 'not_running' as TabsBrowserState }
      : await readBrowser(name, { run, signal, deadline });
    browsers[name] = read.state;
    if (read.tabs) all.push(...read.tabs);
  }
  const result = mode ? metadataFromTabs(all) : matchTabs(all, hosts);
  return { exitCode: 0, output: JSON.stringify({ browsers, ...result, mode }) };
}
