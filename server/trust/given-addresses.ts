import type { DatabaseSync } from 'node:sqlite';
import { parse as parseHtml } from 'parse5';
import { parse as parseDomain } from 'tldts';
import { exactHttpsHost } from '../../workers/protocol/computer-browse.ts';

export const LINKS_PER_PAGE = 2000;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const URL_IN_TEXT = /https:\/\/[^\s<>"'`]+/gi;
const HOST_IN_TEXT =
  /(?<![@\w.\/-])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62})(?![\w-]|\.[a-z0-9])/gi;
const EMAIL_IN_TEXT =
  /(?<![\w.+%-])[a-z0-9][a-z0-9._%+-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?![\w-])/gi;
const ORIGINS = Object.freeze(['owner', 'tab', 'search', 'page']);

interface RequestLabels {
  confidentiality?: unknown;
  sources?: { kind?: unknown; url?: unknown }[] | null;
}
interface HtmlNode {
  nodeName: string;
  tagName?: string;
  attrs?: { name: string; value: string }[];
  content?: HtmlNode;
  childNodes?: HtmlNode[];
}
export type OwnerGiven = { addresses: string[]; hosts: string[]; recipients: string[] };
export type TabsRequestScope = { chatId: string; botId: string; account: string };
export type GivenDecision =
  | { given: false }
  | { given: true; origin: string; address: string; named?: string };

export function addressKey(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !exactHttpsHost(url.hostname))
    return null;
  url.hash = '';
  return url.href;
}

export function namedHost(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const host = value.trim().toLowerCase().replace(/\.$/, '');
  if (!exactHttpsHost(host)) return null;
  const parsed = parseDomain(host, { allowPrivateDomains: true });
  if ((!parsed.isIcann && !parsed.isPrivate) || !parsed.domain || parsed.isIp) return null;
  return host;
}

export function within(host: unknown, named: unknown): boolean {
  return (
    typeof host === 'string' &&
    typeof named === 'string' &&
    (host === named || host.endsWith(`.${named}`))
  );
}

const LOCALE_PREFIX = /^\/(?:(?:intl|locale)\/)?[a-z]{2}(?:-[a-z]{2})?(?=\/|$)/i;

export function canonicalRedirect(fromUrl: unknown, toUrl: unknown): boolean {
  const fromKey = addressKey(fromUrl),
    toKey = addressKey(toUrl);
  if (!fromKey || !toKey) return false;
  const from = new URL(fromKey),
    to = new URL(toKey);
  if (from.port !== to.port || from.search !== to.search) return false;
  const trimPath = (pathname: string) =>
    pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : pathname;
  const fromPath = trimPath(from.pathname);
  const toPath = trimPath(to.pathname);
  const strippedTo = trimPath(toPath.replace(LOCALE_PREFIX, '') || '/');
  const strippedFrom = trimPath(fromPath.replace(LOCALE_PREFIX, '') || '/');
  if (fromPath !== toPath && fromPath !== strippedTo && strippedFrom !== strippedTo) return false;
  if (from.hostname === to.hostname) return true;
  const stripWww = (host: string) => (host.startsWith('www.') ? host.slice(4) : host);
  const base = stripWww(from.hostname);
  const fromParsed = parseDomain(from.hostname, { allowPrivateDomains: true });
  const toParsed = parseDomain(to.hostname, { allowPrivateDomains: true });
  if (base === stripWww(to.hostname) && namedHost(base)) {
    return !!fromParsed.domain && fromParsed.domain === toParsed.domain;
  }
  const sameRegionalBrand =
    from.search === '' &&
    fromParsed.isIcann === true &&
    toParsed.isIcann === true &&
    fromParsed.isPrivate !== true &&
    toParsed.isPrivate !== true &&
    Boolean(fromParsed.domainWithoutSuffix) &&
    fromParsed.domainWithoutSuffix === toParsed.domainWithoutSuffix &&
    stripWww(fromParsed.subdomain ?? '') === stripWww(toParsed.subdomain ?? '');
  return sameRegionalBrand;
}

export function ownerGiven(text: unknown): OwnerGiven {
  if (typeof text !== 'string') return { addresses: [], hosts: [], recipients: [] };
  const own = text
    .split('\n')
    .filter((line) => !/^\s*>/.test(line))
    .join('\n');
  const addresses = new Set<string>(),
    hosts = new Set<string>(),
    recipients = new Set<string>();
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const key = addressKey(match[0].replace(/[.,;:!?)\]}]+$/, ''));
    if (key) addresses.add(key);
  }
  for (const match of own.matchAll(URL_IN_TEXT)) {
    const key = addressKey(match[0].replace(/[.,;:!?)\]}]+$/, ''));
    const host = key && namedHost(new URL(key).hostname);
    if (host) hosts.add(host);
  }
  for (const match of own.replace(URL_IN_TEXT, ' ').matchAll(HOST_IN_TEXT)) {
    const host = namedHost(match[1]);
    if (host) hosts.add(host);
  }
  for (const match of own.matchAll(EMAIL_IN_TEXT)) recipients.add(match[0].toLowerCase());
  return { addresses: [...addresses], hosts: [...hosts], recipients: [...recipients] };
}

export function pageLinks(html: unknown, baseUrl: string): string[] {
  if (typeof html !== 'string' || !addressKey(baseUrl)) return [];
  const links = new Set<string>();
  let base = baseUrl;
  const stack: HtmlNode[] = [parseHtml(html)];
  while (stack.length && links.size < LINKS_PER_PAGE) {
    const node = stack.pop()!;
    if (node.tagName === 'base' && !links.size) {
      const href = node.attrs?.find((attr) => attr.name === 'href')?.value;
      try {
        if (href) base = new URL(href, baseUrl).href;
      } catch {}
    }
    if (node.tagName === 'a' || node.tagName === 'area') {
      const href = node.attrs?.find((attr) => attr.name === 'href')?.value;
      if (href) {
        try {
          const key = addressKey(new URL(href, base).href);
          if (key) links.add(key);
        } catch {}
      }
    }
    if (node.content) stack.push(node.content);
    if (Array.isArray(node.childNodes))
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!);
  }
  return [...links];
}

const TAB_NUMBER =
  '(?:[0-9]+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:-(?:one|two|three|four|five|six|seven|eight|nine))?)';
const TAB_SUBJECT = `(?:all +)?(?:(?:the|my|these|those) +)?(?:${TAB_NUMBER} +)?(?:(?:accommodation|rental|hotel|property|product|research|news|article|travel|shopping) +)*(?:listings|pages|items|tabs)`;
const TAB_TASK_SUFFIX = [
  '(?: +for +(?:a|an|the|my|our) +(?:(?:family|business|leisure) +)?(?:trip|holiday|vacation))?',
  '(?:,? +(?:by|focusing +on) +(?:cost|price|relevance|quality))?',
  '(?:,? +side +by +side)?',
  '(?:,? +in +(?:a|an) +(?:spreadsheet|table|document|report))?',
  '(?:,? +so +(?:that +)?i +can +(?:decide|choose|compare))?',
  `(?:[.!?]+|[.] +(?:we|i) +have +(?:a|an) +${TAB_NUMBER}-(?:day|week|month|year)-old(?: +(?:child|baby|infant))?[.!]?)?`,
].join('');
const TAB_TASK = new RegExp(
  `^(?:please +)?(?:compare|rank|summarize|summarise) +${TAB_SUBJECT} +(?:that +are +|(?:that +)?i +have +)?open +in +my +(?:browser|chrome) +tabs${TAB_TASK_SUFFIX}$`,
  'i',
);

export function explicitTabsRequest(text: unknown): boolean {
  if (typeof text !== 'string' || /[\r\n\u2028\u2029"'`“”‘’]/.test(text)) return false;
  const own = text.trim();
  if (
    /^(?:please +)?(?:(?:what|which) tabs do i have open|(?:show|list|read) +(?:me +)?(?:all +)?my +(?:(?:open|browser|chrome) +)?tabs)[?!.]*$/i.test(
      own,
    )
  )
    return true;
  return TAB_TASK.test(own);
}

export class GivenAddresses {
  declare db: DatabaseSync;
  declare now: () => number;
  constructor(db: DatabaseSync, { now = Date.now }: { now?: () => number } = {}) {
    this.db = db;
    this.now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS run_given_addresses (
        rootRunId TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, origin TEXT NOT NULL, created INTEGER NOT NULL,
        PRIMARY KEY (rootRunId, kind, value, origin)
      );
      CREATE INDEX IF NOT EXISTS run_given_addresses_created ON run_given_addresses(created);
      CREATE TABLE IF NOT EXISTS run_door_hosts (
        rootRunId TEXT NOT NULL, leaseId TEXT NOT NULL, host TEXT NOT NULL, created INTEGER NOT NULL,
        PRIMARY KEY (rootRunId, leaseId, host)
      );`);
  }
  noteDoor(rootRunId: unknown, leaseId: unknown, host: string): void {
    if (
      typeof rootRunId !== 'string' ||
      !rootRunId ||
      typeof leaseId !== 'string' ||
      !leaseId ||
      !exactHttpsHost(host)
    )
      return;
    this.db
      .prepare(
        'INSERT OR IGNORE INTO run_door_hosts(rootRunId,leaseId,host,created) VALUES (?,?,?,?)',
      )
      .run(rootRunId, leaseId, host, this.now());
  }
  doorHosts(leaseId: string): string[] {
    return (
      this.db
        .prepare(`SELECT host FROM run_door_hosts d WHERE leaseId=?
      AND EXISTS (SELECT 1 FROM runs r WHERE r.rootRunId=d.rootRunId AND r.status='running' AND r.deadline>?) ORDER BY created, host`)
        .all(leaseId, this.now()) as { host: string }[]
    ).map((row) => row.host);
  }
  closeDoors(): boolean {
    return (
      this.db
        .prepare(`DELETE FROM run_door_hosts WHERE NOT EXISTS (SELECT 1 FROM runs r WHERE r.rootRunId=run_door_hosts.rootRunId
      AND r.status='running' AND r.deadline>?)`)
        .run(this.now()).changes > 0
    );
  }
  write(rootRunId: unknown, kind: string, values: Iterable<string>, origin: string): void {
    if (typeof rootRunId !== 'string' || !rootRunId || !ORIGINS.includes(origin)) return;
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO run_given_addresses(rootRunId,kind,value,origin,created) VALUES (?,?,?,?,?)',
    );
    const at = this.now();
    for (const value of values) insert.run(rootRunId, kind, value, origin, at);
  }
  noteOwner(rootRunId: unknown, text: unknown, tabsScope?: TabsRequestScope): void {
    const { addresses, hosts, recipients } = ownerGiven(text);
    this.write(rootRunId, 'address', addresses, 'owner');
    this.write(rootRunId, 'host', hosts, 'owner');
    this.write(rootRunId, 'recipient', recipients, 'owner');
    if (tabsScope && explicitTabsRequest(text))
      this.write(
        rootRunId,
        'tabs_metadata',
        [JSON.stringify([tabsScope.chatId, tabsScope.botId, tabsScope.account])],
        'owner',
      );
  }
  tabsRequested(rootRunId: string, scope: TabsRequestScope): boolean {
    return !!this.db
      .prepare(
        "SELECT 1 FROM run_given_addresses WHERE rootRunId=? AND kind='tabs_metadata' AND value=? AND origin='owner'",
      )
      .get(rootRunId, JSON.stringify([scope.chatId, scope.botId, scope.account]));
  }
  noteTabs(rootRunId: string, urls: unknown[] | null | undefined): void {
    const named = this.hosts(rootRunId);
    const keys = (Array.isArray(urls) ? urls : [])
      .map(addressKey)
      .filter(
        (key) => key && named.some((host) => within(new URL(key).hostname, host)),
      ) as string[];
    this.write(rootRunId, 'address', keys, 'tab');
    this.write(
      rootRunId,
      'host',
      [...new Set(keys.map((key) => namedHost(new URL(key).hostname)).filter(Boolean))] as string[],
      'tab',
    );
  }
  noteSearch(rootRunId: unknown, urls: unknown[] | null | undefined): void {
    this.write(
      rootRunId,
      'address',
      (Array.isArray(urls) ? urls : []).map(addressKey).filter(Boolean) as string[],
      'search',
    );
  }
  notePage(rootRunId: string, links: string[] | null | undefined): void {
    const named = this.hosts(rootRunId);
    if (!named.length) return;
    this.write(
      rootRunId,
      'address',
      (Array.isArray(links) ? links : []).filter(
        (key) =>
          addressKey(key) === key && named.some((host) => within(new URL(key).hostname, host)),
      ),
      'page',
    );
  }
  hosts(rootRunId: string): string[] {
    return (
      this.db
        .prepare("SELECT DISTINCT value FROM run_given_addresses WHERE rootRunId=? AND kind='host'")
        .all(rootRunId) as { value: string }[]
    ).map((row) => row.value);
  }
  ownerHosts(rootRunId: string): string[] {
    return (
      this.db
        .prepare(
          "SELECT DISTINCT value FROM run_given_addresses WHERE rootRunId=? AND kind='host' AND origin='owner'",
        )
        .all(rootRunId) as { value: string }[]
    ).map((row) => row.value);
  }
  ownerRecipients(rootRunId: string): string[] {
    return (
      this.db
        .prepare(
          "SELECT DISTINCT value FROM run_given_addresses WHERE rootRunId=? AND kind='recipient' AND origin='owner'",
        )
        .all(rootRunId) as { value: string }[]
    ).map((row) => row.value);
  }
  hostIsGiven(
    rootRunId: unknown,
    host: unknown,
    labels: RequestLabels | null | undefined,
  ): boolean {
    if (typeof rootRunId !== 'string' || !rootRunId || labels?.confidentiality === 'secret')
      return false;
    const named = this.hosts(rootRunId).find((candidate) => within(host, candidate));
    return !!named && holdsOnly(labels, named);
  }
  sitesNamed(rootRunId: unknown, host: string, labels: RequestLabels | null | undefined): boolean {
    if (
      typeof rootRunId !== 'string' ||
      !rootRunId ||
      labels?.confidentiality === 'secret' ||
      !namedHost(host)
    )
      return false;
    const site = parseDomain(host, { allowPrivateDomains: true }).domain;
    return this.hosts(rootRunId).some(
      (named) =>
        within(named, host) &&
        parseDomain(named, { allowPrivateDomains: true }).domain === site &&
        holdsOnly(labels, named),
    );
  }
  decide(
    rootRunId: unknown,
    url: unknown,
    labels: RequestLabels | null | undefined,
    { redirect = false, from = null }: { redirect?: boolean; from?: unknown } = {},
  ): GivenDecision {
    const key = addressKey(url);
    const confidentiality = labels?.confidentiality;
    if (!key || typeof rootRunId !== 'string' || !rootRunId || confidentiality === 'secret')
      return { given: false };
    if (redirect && from && canonicalRedirect(from, key)) {
      const origin = this.decide(rootRunId, from, labels);
      if (origin.given) return { ...origin, address: key };
    }
    const origins = redirect
      ? new Set<string>()
      : new Set(
          (
            this.db
              .prepare(
                "SELECT origin FROM run_given_addresses WHERE rootRunId=? AND kind='address' AND value=?",
              )
              .all(rootRunId, key) as { origin: string }[]
          ).map((row) => row.origin),
        );
    for (const origin of ['owner', 'tab', 'page'])
      if (origins.has(origin)) return { given: true, origin, address: key };
    const parsed = new URL(key);
    const host = parsed.hostname;
    const named = this.hosts(rootRunId).find((candidate) => within(host, candidate)) ?? null;
    if (origins.has('search') && !named) return { given: true, origin: 'search', address: key };
    if (!redirect && !named && !parsed.search) {
      const stripWww = (value: string) => (value.startsWith('www.') ? value.slice(4) : value);
      const targetBase = stripWww(host);
      if (exactHttpsHost(targetBase)) {
        const searchUrls = this.db
          .prepare(
            "SELECT value FROM run_given_addresses WHERE rootRunId=? AND kind='address' AND origin='search'",
          )
          .all(rootRunId) as { value: string }[];
        const matchedSearchHost = searchUrls.some((row) => {
          try {
            return stripWww(new URL(row.value).hostname) === targetBase;
          } catch {
            return false;
          }
        });
        if (matchedSearchHost) return { given: true, origin: 'search', address: key };
      }
    }
    if (named && holdsOnly(labels, named))
      return { given: true, origin: 'named', address: key, named };
    return { given: false };
  }
  sweep(): number | bigint {
    this.db.prepare('DELETE FROM run_door_hosts WHERE created<?').run(this.now() - KEEP_MS);
    return this.db
      .prepare('DELETE FROM run_given_addresses WHERE created<?')
      .run(this.now() - KEEP_MS).changes;
  }
}

function holdsOnly(labels: RequestLabels | null | undefined, named: string): boolean {
  if (labels?.confidentiality === 'public') return true;
  if (labels?.confidentiality !== 'private') return false;
  const sources = Array.isArray(labels.sources) ? labels.sources : [];
  return sources.every((source) => {
    if (source?.kind === 'web') return true;
    try {
      return typeof source?.url === 'string' && within(new URL(source.url).hostname, named);
    } catch {
      return false;
    }
  });
}
