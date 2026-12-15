export const BROWSER_TABS_CAPABILITY = 'tool:browser_tabs';
export const BROWSER_TABS_METADATA_CAPABILITY = 'protocol:browser_tabs:chrome_metadata_v1';
export const BROWSER_TABS_METADATA_MODE = 'chrome_metadata_v1';
export const TAB_BROWSERS = Object.freeze({
  chrome: Object.freeze({ app: 'Google Chrome', label: 'Chrome', title: 'title' }),
  safari: Object.freeze({ app: 'Safari', label: 'Safari', title: 'name' }),
});
export const TAB_LIMITS = Object.freeze({
  hosts: 10,
  tabs: 50,
  titleChars: 200,
  urlChars: 1500,
  answerBytes: 36_000,
});

export type TabBrowser = keyof typeof TAB_BROWSERS;
export type TabsJobRequest = { hosts?: unknown; browser?: unknown; mode?: unknown };
export type TabsJob =
  | { hosts: string[]; browser?: TabBrowser; mode?: never }
  | { hosts: []; browser: 'chrome'; mode: typeof BROWSER_TABS_METADATA_MODE };
export type OpenTab = { url?: unknown; title?: unknown };
export type MatchedTab = { url: string; title: string };
type TabSelection<Tab> = { tabs: Tab[]; matched: number; truncated: boolean };
export type MatchedTabs = TabSelection<MatchedTab>;
export type TabMetadata = { host: string; title: string };

const HOST =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function tabHosts(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length)
    throw new Error('Name at least one site, such as booking.com. Nothing was read.');
  if (value.length > TAB_LIMITS.hosts)
    throw new Error(`Name at most ${TAB_LIMITS.hosts} sites in one call. Nothing was read.`);
  const hosts = (value as unknown[]).map((entry) => {
    let host = typeof entry === 'string' ? entry.trim().toLowerCase() : '';
    if (host.includes('://')) {
      try {
        host = new URL(host).hostname;
      } catch {}
    }
    host = host.replace(/\.$/, '');
    if (!HOST.test(host))
      throw new Error(
        `"${String(entry).slice(0, 80)}" is not a site name. Use only the site, such as booking.com. Nothing was read.`,
      );
    return host;
  });
  return [...new Set(hosts)];
}

export function validateTabsJob(input: unknown): TabsJob;
export function validateTabsJob<Input extends TabsJobRequest | null | undefined>(
  input: Input,
): TabsJob {
  if (input?.mode !== undefined) {
    if (
      input.mode !== BROWSER_TABS_METADATA_MODE ||
      !Array.isArray(input.hosts) ||
      input.hosts.length ||
      input.browser !== 'chrome'
    )
      throw new Error('Unsupported browser tab mode. Nothing was read.');
    return { hosts: [], browser: 'chrome', mode: BROWSER_TABS_METADATA_MODE };
  }
  const job: TabsJob = { hosts: tabHosts(input?.hosts) };
  if (input?.browser !== undefined) {
    if (typeof input.browser !== 'string' || !Object.hasOwn(TAB_BROWSERS, input.browser))
      throw new Error('Choose chrome or safari, or leave the browser out to read both.');
    job.browser = input.browser as TabBrowser;
  }
  return job;
}

const within = (host: string, named: string) => host === named || host.endsWith(`.${named}`);
const tabTitle = (title: unknown) =>
  typeof title === 'string'
    ? title.replace(/\s+/g, ' ').trim().slice(0, TAB_LIMITS.titleChars)
    : '';

function boundTabs<Tab>(matched: Tab[]): TabSelection<Tab> {
  const kept: Tab[] = [];
  let bytes = 0;
  for (const tab of matched) {
    bytes += Buffer.byteLength(JSON.stringify(tab)) + 1;
    if (kept.length >= TAB_LIMITS.tabs || bytes > TAB_LIMITS.answerBytes) break;
    kept.push(tab);
  }
  return { tabs: kept, matched: matched.length, truncated: kept.length < matched.length };
}

export function tabMetadata(tabs: unknown): TabSelection<TabMetadata> {
  const matched: TabMetadata[] = [];
  for (const tab of (Array.isArray(tabs) ? tabs : []) as { host?: unknown; title?: unknown }[]) {
    if (typeof tab?.host !== 'string' || !tab.host || tab.host.length > 253) continue;
    let url: URL;
    try {
      url = new URL(`https://${tab.host}`);
    } catch {
      continue;
    }
    if (
      url.hostname !== tab.host ||
      url.username ||
      url.password ||
      url.port ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      continue;
    matched.push({ host: url.hostname, title: tabTitle(tab.title) });
  }
  return boundTabs(matched);
}

export function metadataFromTabs(tabs: unknown): ReturnType<typeof tabMetadata> {
  const rows: TabMetadata[] = [];
  for (const tab of (Array.isArray(tabs) ? tabs : []) as OpenTab[]) {
    let url: URL;
    try {
      url = new URL(typeof tab?.url === 'string' ? tab.url : '');
    } catch {
      continue;
    }
    if (!['http:', 'https:'].includes(url.protocol)) continue;
    rows.push({ host: url.hostname.replace(/\.$/, ''), title: tabTitle(tab.title) });
  }
  return tabMetadata(rows);
}

export function matchTabs(tabs: unknown, hosts: unknown): MatchedTabs {
  const named = tabHosts(hosts);
  const seen = new Set<string>(),
    matched: MatchedTab[] = [];
  for (const tab of (Array.isArray(tabs) ? tabs : []) as OpenTab[]) {
    let url: URL;
    try {
      url = new URL(typeof tab?.url === 'string' ? tab.url : '');
    } catch {
      continue;
    }
    if (url.hostname.endsWith('.')) url.hostname = url.hostname.slice(0, -1);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      !named.some((host) => within(url.hostname, host))
    )
      continue;
    url.username = '';
    url.password = '';
    if (url.href.length > TAB_LIMITS.urlChars || seen.has(url.href)) continue;
    seen.add(url.href);
    matched.push({ url: url.href, title: tabTitle(tab.title) });
  }
  return boundTabs(matched);
}

export function tabsScript(browser: string): string {
  if (!Object.hasOwn(TAB_BROWSERS, browser)) throw new Error('Unknown browser.');
  const { app, title } = TAB_BROWSERS[browser as TabBrowser];
  return `function run() {
  const app = Application(${JSON.stringify(app)});
  if (!app.running()) return JSON.stringify({ running: false, tabs: [] });
  const tabs = [];
  ${
    browser === 'chrome'
      ? `const windows = app.windows();
  for (let w = 0; w < windows.length; w++) {
    try { if (windows[w].mode() !== 'normal') continue; } catch { continue; }
    const urls = windows[w].tabs.url(), titles = windows[w].tabs.${title}();
    for (let t = 0; t < urls.length; t++) tabs.push({ url: urls[t], title: titles[t] });
  }`
      : `const urls = app.windows.tabs.url(), titles = app.windows.tabs.${title}();
  for (let w = 0; w < urls.length; w++) for (let t = 0; t < urls[w].length; t++) tabs.push({ url: urls[w][t], title: titles[w][t] });`
  }
  return JSON.stringify({ running: true, tabs });
}`;
}
