import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import type { LookupFunction } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { isPublicAddress } from './media-proxy.ts';
import type { LookupDone, ResolveHost, TlsOptions } from './media-proxy.ts';
import type { RenderedPage } from './home-firecrawl.ts';
import { pageLinks } from '../trust/index.ts';

type NeedsBrowser = {
  status: 'needs_browser';
  url: string;
  httpStatus: number;
  reason: string;
  next: string;
  links?: undefined;
};
type PageRead = {
  status: 'ok';
  url: string;
  title: string | null;
  contentType: string;
  chars: number;
  text: string;
  nextOffset: number | null;
  links: string[];
};
type PageContent = {
  text: string;
  title: string | null;
  contentType: string;
  body: string;
  links?: string[];
};
type DecideHop = (next: string) => string | null | Promise<string | null>;
type WebReadOptions = {
  resolve?: ResolveHost;
  isPublic?: (address: string) => boolean;
  allowHomeNetwork?: boolean;
  tls?: TlsOptions;
  fetchImpl?: typeof undiciFetch;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  render?: ((url: string, signal?: AbortSignal) => Promise<RenderedPage | null>) | null;
};
type FetchedPage = Awaited<ReturnType<typeof undiciFetch>>;

export const WEB_READ_LIMITS = Object.freeze({
  urlChars: 2048,
  timeoutMs: 20_000,
  redirects: 3,
  fetchBytes: 2 * 1024 * 1024,
  textChars: 32 * 1024,
});

const BLOCKED_METADATA_OR_ROUTER = (() => {
  const list = new BlockList();
  list.addSubnet('0.0.0.0', 8, 'ipv4');
  list.addSubnet('169.254.0.0', 16, 'ipv4');
  list.addAddress('192.168.0.1', 'ipv4');
  list.addAddress('192.168.1.1', 'ipv4');
  list.addAddress('10.0.0.1', 'ipv4');
  list.addAddress('172.16.0.1', 'ipv4');
  list.addAddress('::', 'ipv6');
  list.addSubnet('fe80::', 10, 'ipv6');
  list.addAddress('fd00:ec2::254', 'ipv6');
  return list;
})();

const IPV4_MAPPED = (() => {
  const list = new BlockList();
  list.addSubnet('::ffff:0:0', 96, 'ipv6');
  return list;
})();

function stripBrackets(value: string): string {
  return value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value;
}

function unwrapMappedIpv4(address: string): string {
  const [hiHex, loHex] = new URL(`http://[${address}]/`).hostname.slice(8, -1).split(':') as [
    string,
    string,
  ];
  const hi = parseInt(hiHex, 16);
  const lo = parseInt(loHex, 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

export function isBlockedMetadataOrRouter(address: string): boolean {
  const clean = stripBrackets(address);
  const family = isIP(clean);
  if (!family) return false;
  return BLOCKED_METADATA_OR_ROUTER.check(clean, family === 4 ? 'ipv4' : 'ipv6');
}

const BUILTIN_HOME_HOST_SUFFIX = /\.(?:local|lan|home|internal|ts\.net)$/i;

export function configuredHomeDomains(
  raw: string | undefined = process.env.BOTROOM_HOME_DOMAINS,
): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) =>
      entry
        .trim()
        .toLowerCase()
        .replace(/^\.+|\.+$/g, ''),
    )
    .filter((entry) => entry.length > 0 && /^[a-z0-9.-]+$/.test(entry));
}

export function isHomeHost(
  hostname: string,
  extraDomains: readonly string[] = configuredHomeDomains(),
): boolean {
  const clean = stripBrackets(hostname).toLowerCase();
  if (clean === 'localhost' || BUILTIN_HOME_HOST_SUFFIX.test(clean)) return true;
  if (extraDomains.some((domain) => clean === domain || clean.endsWith(`.${domain}`))) return true;
  const family = isIP(clean);
  if (!family) return false;
  const effective =
    family === 6 && IPV4_MAPPED.check(clean, 'ipv6') ? unwrapMappedIpv4(clean) : clean;
  return !isPublicAddress(effective) && !isBlockedMetadataOrRouter(effective);
}

export function readUrl(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > WEB_READ_LIMITS.urlChars) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username ||
    url.password ||
    !url.hostname
  )
    return null;
  if (url.protocol === 'http:' && !isHomeHost(url.hostname)) return null;
  url.hash = '';
  return url.href.length > WEB_READ_LIMITS.urlChars ? null : url.href;
}

const ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
]);
const decode = (text: string) =>
  text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all: string, key: string) => {
    if (key[0] === '#') {
      const code =
        key[1] === 'x' || key[1] === 'X' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
      return Number.isSafeInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : all;
    }
    return ENTITIES.get(key.toLowerCase()) ?? all;
  });

function pageText(body: string, contentType = '') {
  if (/json|text\/plain|xml|markdown|x-yaml|csv/i.test(contentType) && !/html/i.test(contentType))
    return body.trim();
  const without = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<head\b[\s\S]*?<\/head>/gi, ' ')
    .replace(/<\/(p|div|section|article|li|tr|h[1-6]|blockquote|pre)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decode(without)
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

const CHALLENGE =
  /captcha|bot or not|human side|are you (?:a )?(?:human|robot)|verify (?:you are|that you)|just a moment|checking your browser|unusual traffic|press (?:&|and) hold|access denied|enable javascript/i;
const NEEDS_BROWSER_NEXT = 'This site needs a real browser. Open it with your own browser.';

function botCheckReason(text: string, title: string, contentType: string) {
  return (!contentType || /html/i.test(contentType)) &&
    text.length < 1500 &&
    CHALLENGE.test(`${title} ${text}`)
    ? 'The site answered with a bot check, not the page.'
    : null;
}

const needsBrowser = (url: string, httpStatus: number, reason: string): NeedsBrowser => ({
  status: 'needs_browser',
  url,
  httpStatus,
  reason,
  next: NEEDS_BROWSER_NEXT,
});

function titleOf(body: string) {
  const match = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(body);
  return match ? decode(match[1]!).replace(/\s+/g, ' ').trim() : null;
}

export function createWebRead({
  resolve = (hostname: string) => dnsLookup(hostname, { all: true, verbatim: true }),
  isPublic = isPublicAddress,
  allowHomeNetwork = true,
  tls = {},
  fetchImpl = undiciFetch,
  timeoutMs = WEB_READ_LIMITS.timeoutMs,
  maxBytes = WEB_READ_LIMITS.fetchBytes,
  maxRedirects = WEB_READ_LIMITS.redirects,
  render = null,
}: WebReadOptions = {}) {
  const addressAllowed = (address: string) =>
    allowHomeNetwork ? !isBlockedMetadataOrRouter(address) : isPublic(address);
  const lookup = (
    hostname: string,
    options: { all?: boolean } | LookupDone,
    callback: LookupDone,
  ) => {
    const done = typeof options === 'function' ? options : callback;
    const all = typeof options === 'object' && options?.all;
    Promise.resolve(resolve(hostname))
      .then((records) => {
        const list = (Array.isArray(records) ? records : [records]).filter(
          (record) => record && isIP(record.address),
        );
        if (!list.length) throw Object.assign(new Error('No address.'), { code: 'ENOTFOUND' });
        if (list.some((record) => !addressAllowed(record.address)))
          throw Object.assign(new Error('That address is blocked by network safety rules.'), {
            code: 'EBLOCKED',
          });
        const pinned = list.map((record) => ({
          address: record.address,
          family: isIP(record.address),
        }));
        if (all) done(null, pinned);
        else done(null, pinned[0]!.address, pinned[0]!.family);
      })
      .catch((error) => done(error));
  };
  const agent = new Agent({
    connect: { ...tls, lookup: lookup as LookupFunction, timeout: timeoutMs },
    connections: 2,
  });

  async function readBounded(response: FetchedPage) {
    const reader = response.body?.getReader();
    if (!reader) return '';
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      chunks.push(chunk);
      total += chunk.length;
      if (total >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    return Buffer.concat(chunks).subarray(0, maxBytes).toString('utf8');
  }

  function pageRead(
    url: string,
    { text, title, contentType, body, links }: PageContent,
    offset: number,
  ): PageRead {
    const slice = text.slice(offset, offset + WEB_READ_LIMITS.textChars);
    const extractedLinks =
      links && links.length
        ? links
        : /html/i.test(contentType) || /<a\s/i.test(body)
          ? pageLinks(body, url)
          : [];
    return {
      status: 'ok',
      url,
      title,
      contentType: contentType.split(';')[0] || 'text/plain',
      chars: text.length,
      text: slice,
      nextOffset: offset + slice.length < text.length ? offset + slice.length : null,
      links: extractedLinks,
    };
  }

  async function rendered(blocked: NeedsBrowser, offset: number, signal?: AbortSignal) {
    const page = render ? await render(blocked.url, signal) : null;
    signal?.throwIfAborted();
    if (!page || page.status < 200 || page.status > 299) return blocked;
    const body = Buffer.from(page.body).subarray(0, maxBytes).toString('utf8');
    const text = page.markdown?.trim() ? page.markdown.trim() : pageText(body, page.contentType);
    const title = page.title ?? titleOf(body);
    const content = {
      ...page,
      body,
      text,
      title,
      links: page.links ?? pageLinks(body, blocked.url),
    };
    if (!content.text || botCheckReason(content.text, content.title ?? '', page.contentType))
      return blocked;
    return pageRead(blocked.url, content, offset);
  }

  return async function read(
    href: string,
    {
      offset = 0,
      decideHop = null,
      signal: callerSignal,
    }: { offset?: number; decideHop?: DecideHop | null; signal?: AbortSignal } = {},
  ): Promise<PageRead | NeedsBrowser> {
    callerSignal?.throwIfAborted();
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2_000_000)
      throw Object.assign(new Error('offset must be a whole number from 0 to 2,000,000.'), {
        status: 400,
      });
    const signal = AbortSignal.any([
      AbortSignal.timeout(timeoutMs),
      ...([callerSignal].filter(Boolean) as AbortSignal[]),
    ]);
    let current = href;
    for (let hop = 0; ; hop++) {
      callerSignal?.throwIfAborted();
      const url = new URL(current);
      const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
      if (url.username || url.password || (url.protocol !== 'https:' && url.protocol !== 'http:'))
        throw Object.assign(new Error('Only http and https pages can be read.'), { status: 400 });
      if (url.protocol === 'http:' && (!allowHomeNetwork || !isHomeHost(host)))
        throw Object.assign(new Error('Only a public https page can be read.'), { status: 400 });
      if (isIP(host) && !addressAllowed(host))
        throw Object.assign(new Error('That address is blocked by network safety rules.'), {
          status: 403,
        });
      let response: FetchedPage;
      try {
        response = await fetchImpl(current, {
          dispatcher: agent,
          redirect: 'manual',
          signal,
          headers: {
            accept:
              'text/html,application/json,application/xml,text/plain;q=0.9,text/markdown;q=0.8,*/*;q=0.5',
            'user-agent':
              'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Botroom/1.0',
          },
        });
      } catch (error) {
        callerSignal?.throwIfAborted();
        const code =
          (error as { cause?: { code?: unknown }; code?: unknown } | null)?.cause?.code ??
          (error as { code?: unknown } | null)?.code;
        if (code === 'EBLOCKED')
          throw Object.assign(new Error('That page is not on the public internet.'), {
            status: 403,
          });
        if (signal.aborted)
          throw Object.assign(new Error('The page took too long to answer.'), { status: 504 });
        throw Object.assign(new Error('Could not reach the page.'), { status: 502 });
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel().catch(() => {});
        if (hop >= maxRedirects)
          throw Object.assign(new Error('The page redirected too many times.'), { status: 502 });
        let next: URL;
        try {
          next = new URL(response.headers.get('location') ?? '', current);
        } catch {
          throw Object.assign(new Error('The page redirected somewhere invalid.'), { status: 502 });
        }
        next.hash = '';
        const refused = decideHop ? await decideHop(next.href) : null;
        if (refused)
          throw Object.assign(new Error(refused), { status: 403, code: 'redirect_refused' });
        current = next.href;
        continue;
      }
      if (response.status < 200 || response.status > 299) {
        if (response.status === 403) {
          await response.body?.cancel().catch(() => {});
          return rendered(
            needsBrowser(current, response.status, 'The site refused the read (403).'),
            offset,
            callerSignal,
          );
        }
        if (response.status === 429 || response.status === 503) {
          const errorType = response.headers.get('content-type') ?? '';
          const body = await readBounded(response);
          const reason =
            botCheckReason(pageText(body, errorType), titleOf(body) ?? '', errorType) ??
            (render ? `The site limited the direct read (${response.status}).` : null);
          if (reason)
            return rendered(needsBrowser(current, response.status, reason), offset, callerSignal);
        } else await response.body?.cancel().catch(() => {});
        throw Object.assign(new Error(`The page answered ${response.status}.`), { status: 502 });
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (/^application\/pdf\b/i.test(contentType) && render) {
        await response.body?.cancel().catch(() => {});
        const pdfPage = await rendered(
          needsBrowser(current, response.status, 'This PDF needs rendering.'),
          offset,
          callerSignal,
        );
        if (pdfPage.status === 'ok') return pdfPage;
        throw Object.assign(
          new Error(`That address is ${contentType.split(';')[0]}, not a readable page.`),
          { status: 415 },
        );
      }
      if (
        /^image\/|^audio\/|^video\/|application\/octet-stream|application\/pdf|application\/zip/i.test(
          contentType,
        )
      ) {
        await response.body?.cancel().catch(() => {});
        throw Object.assign(
          new Error(`That address is ${contentType.split(';')[0]}, not a readable page.`),
          { status: 415 },
        );
      }
      const body = await readBounded(response).catch((error) => {
        callerSignal?.throwIfAborted();
        throw error;
      });
      callerSignal?.throwIfAborted();
      const text = pageText(body, contentType);
      const title = /html/i.test(contentType) ? titleOf(body) : null;
      const reason =
        offset > 0 && !render
          ? null
          : !text
            ? 'The page has no readable text.'
            : botCheckReason(text, title ?? '', contentType);
      if (reason)
        return rendered(needsBrowser(current, response.status, reason), offset, callerSignal);
      return pageRead(current, { text, title, contentType, body }, offset);
    }
  };
}
