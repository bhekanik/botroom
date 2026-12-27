import { PAGE_LIMITS } from './pages.ts';
import type { PageSourceFile, PageView, Pages, PublishInput } from './pages.ts';
import { PAGE_BUNDLE } from '../../workers/protocol/pages-files.ts';

export type PublishPageArgs = {
  title?: unknown;
  html?: string;
  markdown?: string;
  path?: string;
  computer?: string;
  files?: PageSourceFile[];
  page?: string;
  keep?: unknown;
};

export const PUBLISH_PAGE_DESCRIPTION = `Publish a page: a durable, static document with its own link, for work that deserves more than a reply, such as a report, a comparison, a plan with a diagram or a small tool. Send the page as markdown (Botroom renders it as a clean reading page, so prefer it for text, tables and lists) or as one self-contained html document (inline every style, script and image as a data: URI: a page cannot load anything from another address, and a page cannot call a server). At most ${PAGE_LIMITS.documentBytes / 1024} KB. Or, for a site or report you built on your own computer, pass path instead: a folder in your bot home (use \${BOTROOM_BOT_HOME:-$HOME} in shell commands) with an index.html at its top level and its own css, js, images and fonts, or one .html or .md file. Up to ${PAGE_BUNDLE.bytes / 1024 / 1024} MB and ${PAGE_BUNDLE.files} files, with no symlinks and no hidden files; pass computer when you have more than one. Send exactly one of markdown, html or path. The call returns the link; give it to the person in your reply, with one line on what is on it. The page opens only for the person it was made for, inside their network, and they decide who else can open it. Pass page (an id from an earlier call or page_list) to add a new version behind the same link, for example when asked to change it: the open page updates by itself. A page expires 30 days after its newest version unless the person keeps it; pass keep: true only when they asked for the page to be kept. If you read outside content (the web, mail, files) before publishing, the page is made with scripts off and every link out is shown as plain text: write it as a static document. Never put a password, key or secret in a page. You cannot delete a page or change who can open it; the person does that.`;
export const PAGE_LIST_DESCRIPTION =
  'List the pages you published for this person that are still live, with their ids, titles, links, versions and expiry. Use it to inspect or verify pages you published (never web_read) and to find a page before adding a version.';

export function pagesHostName(value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  const host = String(value).trim().toLowerCase();
  if (
    !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/.test(host) ||
    host.length > 200
  )
    throw new Error(
      'BOTROOM_PAGES_HOST must be a host name such as pages.example.com, without a scheme or path.',
    );
  return host;
}

const plain = (page: PageView) => ({
  id: page.id,
  title: page.title,
  link: page.link,
  version: page.version,
  visibility: page.visibility,
  keep: page.keep,
  expiresAt: page.expiresAt,
  scriptsOff: page.scriptsOff,
});

export function onePageSource(args: Pick<PublishPageArgs, 'html' | 'markdown' | 'path'>): void {
  if ([args.html, args.markdown, args.path].filter((value) => value !== undefined).length !== 1)
    throw new Error('Send the page as exactly one of markdown, html or path.');
}

export async function publishPage(
  pages: Pick<Pages, 'publish'>,
  args: PublishPageArgs,
  {
    account,
    botId,
    chatId,
    runId,
    marked,
    redact,
    left = [],
  }: Pick<PublishInput, 'account' | 'botId' | 'chatId' | 'runId' | 'marked' | 'redact'> & {
    left?: string[];
  },
) {
  const page = await pages.publish({
    account,
    botId,
    chatId,
    runId,
    marked,
    title: args.title,
    html: args.html,
    markdown: args.markdown,
    files: args.files,
    page: args.page,
    keep: args.keep === true,
    redact,
  });
  const scripts = page.scriptsOff
    ? ' This version has scripts off because you read outside content, and its links out are shown as text; the person can turn scripts on for it.'
    : '';
  const skipped = left.length
    ? ` These files were left out because a page cannot carry their type: ${left.join(', ')}.`
    : '';
  return {
    status: 'published',
    ...plain(page),
    notice: `Give the person this link: ${page.link}${scripts}${skipped} Only the person can open it, inside their network; they choose who else can.`,
  };
}

export function listPages(
  pages: Pick<Pages, 'list'>,
  { account, botId }: { account: string; botId: string },
) {
  return {
    pages: pages
      .list(account, { botId })
      .filter((page) => page.removed === null)
      .map(plain),
  };
}
