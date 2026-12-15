import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { NotFound } from '../access/index.ts';
import type { KeyedLock } from '../store/index.ts';
import { sensitive } from '../trust/index.ts';
import { renderMarkdownPage } from './pages-markdown.ts';
import { rewriteMarkedFile } from './pages-rewrite.ts';
import {
  DAY,
  PAGE_LIMITS,
  pageCommandRefusal,
  pageHash as hash,
  refusePage as refuse,
} from './page-model.ts';
import type { PageFile, PageRow, PageSourceFile, PublishInput } from './page-model.ts';
import {
  PAGE_BUNDLE,
  isPageText,
  pageFileType,
  pagePathProblem,
} from '../../workers/protocol/pages-files.ts';

type PagePublishing<View> = {
  db: DatabaseSync;
  directory: string;
  now: () => number;
  pagesHost: string;
  publishing: KeyedLock;
  removedBots: Set<string>;
  goneWithBot: () => NotFound;
  owned: (account: string, id: string) => PageRow;
  row: (id: string) => PageRow | null;
  audit: (
    page: Pick<PageRow, 'id' | 'account' | 'botId'>,
    event: string,
    options?: { version?: number | null; detail?: string | null; actor?: string },
  ) => void;
  expiryDays: (account: string) => number;
  view: (page: PageRow) => View;
  dirOf: (id: string, version: number | null) => string;
};

const SECRET_REFUSED =
  'The page looks like it contains a password, key or saved secret, so it wasn’t published. Leave secrets out of pages.';

function bundleFiles(
  bundle: PageSourceFile[],
  { marked, leaks }: { marked: boolean; leaks: (text: string) => unknown },
): PageFile[] {
  if (!bundle.length || bundle.length > PAGE_BUNDLE.files)
    throw refuse(`A page holds from 1 to ${PAGE_BUNDLE.files} files.`);
  const seen = new Set<string>();
  let total = 0;
  const out = bundle.map((file) => {
    const problem = pagePathProblem(file?.path);
    if (problem) throw refuse(problem);
    const type = pageFileType(file.path);
    if (!type || !Buffer.isBuffer(file.bytes) || seen.has(file.path))
      throw refuse(`“${String(file.path).slice(0, 80)}” is not a file a page can hold.`);
    seen.add(file.path);
    total += file.bytes.length;
    if (total > PAGE_BUNDLE.bytes)
      throw refuse(
        `The page is larger than ${PAGE_BUNDLE.bytes / 1024 / 1024} MB. Make it smaller.`,
      );
    if (marked && type === 'image/svg+xml')
      throw refuse(
        `“${file.path}” is an SVG file. After reading outside content a page cannot carry one, because its links cannot be made safe. Put the drawing inline in the HTML, or save it as a PNG.`,
      );
    let bytes = file.bytes;
    if (isPageText(type)) {
      const text = bytes.toString('utf8');
      if (leaks(text))
        throw refuse(
          `“${file.path}” looks like it contains a password, key or saved secret, so the page wasn’t published. Leave secrets out of pages.`,
        );
      if (marked && type === 'text/html')
        bytes = Buffer.from(rewriteMarkedFile(text, { file: file.path }), 'utf8');
    }
    return { path: file.path, type, bytes };
  });
  if (!seen.has('index.html'))
    throw refuse('A page needs an index.html at its top level. That is the page the link opens.');
  return out;
}

export function createPagePublisher<View>({
  db,
  directory,
  now,
  pagesHost,
  publishing,
  removedBots,
  goneWithBot,
  owned,
  row,
  audit,
  expiryDays,
  view,
  dirOf,
}: PagePublishing<View>) {
  async function writeVersion(id: string, version: number, files: PageFile[]): Promise<void> {
    const final = dirOf(id, version),
      temp = join(directory, id, `.${version}.tmp`);
    await rm(temp, { recursive: true, force: true });
    await mkdir(temp, { recursive: true, mode: 0o700 });
    for (const file of files) {
      await mkdir(dirname(join(temp, file.path)), { recursive: true, mode: 0o700 });
      await writeFile(join(temp, file.path), file.bytes, { mode: 0o600 });
    }
    await rm(final, { recursive: true, force: true });
    await rename(temp, final);
  }

  return async function publish({
    account,
    botId,
    chatId,
    runId = null,
    entryId = null,
    marked,
    title,
    html,
    markdown,
    files: bundle,
    page: existingId,
    keep = false,
    redact = null,
    fromCall = null,
  }: PublishInput) {
    if (typeof marked !== 'boolean')
      throw new TypeError('publish needs to know whether the run read outside content.');
    const name = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
    if (!name) throw refuse('Give the page a short title.');
    if (name.length > PAGE_LIMITS.titleChars)
      throw refuse(`The page title is too long (${PAGE_LIMITS.titleChars} characters at most).`);
    if (
      [typeof html === 'string', typeof markdown === 'string', Array.isArray(bundle)].filter(
        Boolean,
      ).length !== 1
    )
      throw refuse(
        'Send the page as html or as markdown, or from a path: one of them, not both and not neither.',
      );
    const leaks = (text: string) => sensitive(text) || (redact && redact(text) !== text);
    if (sensitive(name) || (redact && redact(name) !== name)) throw refuse(SECRET_REFUSED);
    let files: PageFile[];
    if (bundle) files = bundleFiles(bundle, { marked, leaks });
    else {
      const source = (html ?? markdown) as string;
      if (!source.trim()) throw refuse('The page is empty.');
      const bytes = Buffer.byteLength(source, 'utf8');
      if (bytes > PAGE_LIMITS.documentBytes)
        throw refuse(
          `The page is ${Math.ceil(bytes / 1024)} KB; ${PAGE_LIMITS.documentBytes / 1024} KB at most. Make it smaller.`,
        );
      if (leaks(source)) throw refuse(SECRET_REFUSED);
      let document =
        html ?? renderMarkdownPage({ title: name, markdown, fonts: Boolean(pagesHost) });
      if (marked) document = rewriteMarkedFile(document, { file: 'index.html' });
      files = [{ path: 'index.html', type: 'text/html', bytes: Buffer.from(document, 'utf8') }];
    }
    const size = files.reduce((sum, file) => sum + file.bytes.length, 0);
    const id = existingId === undefined ? randomBytes(16).toString('hex') : null;
    return publishing.run(botId, async () => {
      if (removedBots.has(botId)) throw goneWithBot();
      const before = id ? null : owned(account, existingId!);
      if (before) {
        const refused = pageCommandRefusal('publish_version', before, now());
        if (refused) throw refused;
        if (before.botId !== botId)
          throw refuse('That page belongs to another bot. Publish a new page.', 404);
      }
      if (
        !before &&
        (
          db
            .prepare('SELECT COUNT(*) AS n FROM pages WHERE botId=? AND removed IS NULL')
            .get(botId) as { n: number }
        ).n >= PAGE_LIMITS.pagesPerBot
      ) {
        throw refuse(
          `This bot already has ${PAGE_LIMITS.pagesPerBot} pages. Ask the person to delete some first. Nothing was published.`,
        );
      }
      const used = (
        db
          .prepare(
            'SELECT COALESCE(SUM(v.bytes),0) AS n FROM page_versions v JOIN pages p ON p.id=v.pageId WHERE p.botId=? AND p.removed IS NULL',
          )
          .get(botId) as { n: number }
      ).n;
      if (used + size > PAGE_LIMITS.bytesPerBot)
        throw refuse(
          'This bot’s pages already fill their 1 GiB. Ask the person to delete some first. Nothing was published.',
        );
      const version = before ? before.currentVersion + 1 : 1;
      const pageKey = (before?.id ?? id) as string;
      const t = now();
      const kept = before?.keep === 1 || keep === true;
      let stale: number[] = [];
      try {
        await writeVersion(pageKey, version, files);
        db.exec('BEGIN IMMEDIATE');
        const standing = before ? row(pageKey) : undefined;
        if (removedBots.has(botId) || standing === null) throw goneWithBot();
        const refused = standing ? pageCommandRefusal('publish_version', standing, t) : null;
        if (refused) throw refused;
        if (before)
          db.prepare(
            'UPDATE pages SET title=?, currentVersion=?, keep=?, expiresAt=?, updated=? WHERE id=?',
          ).run(
            name,
            version,
            kept ? 1 : 0,
            kept ? null : t + expiryDays(account) * DAY,
            t,
            pageKey,
          );
        else
          db.prepare(
            'INSERT INTO pages (id, botId, account, chatId, title, visibility, currentVersion, keep, expiresAt, created, updated, fromCall) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
          ).run(
            pageKey,
            botId,
            account,
            chatId,
            name,
            'owner',
            version,
            kept ? 1 : 0,
            kept ? null : t + expiryDays(account) * DAY,
            t,
            t,
            fromCall,
          );
        db.prepare(
          'INSERT INTO page_versions (pageId, version, entryId, runId, marked, scriptsOnBy, scriptsOnAt, files, bytes, hash, created) VALUES (?,?,?,?,?,NULL,NULL,?,?,?,?)',
        ).run(
          pageKey,
          version,
          entryId,
          runId,
          marked ? 1 : 0,
          JSON.stringify(
            files.map((file) => ({ path: file.path, type: file.type, bytes: file.bytes.length })),
          ),
          size,
          files.length === 1
            ? hash(files[0]!.bytes)
            : hash(files.map((file) => `${file.path}:${hash(file.bytes)}`).join('\n')),
          t,
        );
        stale = (
          db
            .prepare(
              'SELECT version FROM page_versions WHERE pageId=? ORDER BY version DESC LIMIT -1 OFFSET ?',
            )
            .all(pageKey, PAGE_LIMITS.versionsKept) as { version: number }[]
        ).map((r) => r.version);
        for (const old of stale)
          db.prepare('DELETE FROM page_versions WHERE pageId=? AND version=?').run(pageKey, old);
        audit({ id: pageKey, account, botId }, 'publish', {
          version,
          detail: marked ? 'scripts off' : 'scripts on',
          actor: 'bot',
        });
        db.exec('COMMIT');
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        const gone = removedBots.has(botId);
        await rm(dirOf(pageKey, version), { recursive: true, force: true });
        if (!before || gone) await rm(join(directory, pageKey), { recursive: true, force: true });
        throw gone && !(error instanceof NotFound) ? goneWithBot() : error;
      }
      for (const old of stale) await rm(dirOf(pageKey, old), { recursive: true, force: true });
      const published = row(pageKey);
      if (!published) throw goneWithBot();
      return view(published);
    });
  };
}
