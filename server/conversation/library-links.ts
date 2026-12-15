import { randomUUID } from 'node:crypto';
import { NotFound } from '../access/index.ts';
import { SAVED_FILES_PER_ACCOUNT } from './saved-files.ts';
import type { DatabaseSync } from 'node:sqlite';

export type FileLink = { url: string; source: string; name?: string };
type FoundLink = { raw: string; label: string | null };
type LibraryLinkRow = {
  id: string;
  account: string;
  botId: string;
  chatId: string;
  entryId: string;
  url: string;
  name: string;
  source: string;
  created: number;
  removed: number | null;
};
export type LibraryLinkInput = {
  account: string;
  botId: string;
  chatId: string;
  entryId?: unknown;
  url: unknown;
  name?: unknown;
  source?: unknown;
  explicit?: boolean;
};
type LinkOutcome = { added: boolean; reason?: 'removed' | 'full'; id?: string; moved?: boolean };
export type LibraryLinks = ReturnType<typeof createLibraryLinks>;

const LINK_PREFIX = 'link:';
const URL_MAX = 2048;
const NAME_MAX = 200;

const GOOGLE_KINDS: Record<string, string | undefined> = {
  spreadsheets: 'Google Sheets',
  document: 'Google Docs',
  presentation: 'Google Slides',
  forms: 'Google Forms',
};
function knownFile(url: URL): FileLink | null {
  const host = url.hostname.replace(/^www\./, ''),
    parts = url.pathname.split('/').filter(Boolean);
  if (host === 'docs.google.com' && GOOGLE_KINDS[parts[0]!] && parts[1] === 'd' && parts[2])
    return {
      url: `https://docs.google.com/${parts[0]}/d/${parts[2]}`,
      source: GOOGLE_KINDS[parts[0]!]!,
    };
  if (host === 'drive.google.com' && parts[0] === 'file' && parts[1] === 'd' && parts[2])
    return { url: `https://drive.google.com/file/d/${parts[2]}`, source: 'Google Drive' };
  if (host === 'drive.google.com' && parts[0] === 'open' && url.searchParams.get('id'))
    return {
      url: `https://drive.google.com/file/d/${url.searchParams.get('id')}`,
      source: 'Google Drive',
    };
  if (host === 'github.com' && parts[2] === 'blob' && parts.length >= 5)
    return { url: `https://github.com/${parts.join('/')}`, source: 'GitHub', name: parts.at(-1) };
  if (host === 'raw.githubusercontent.com' && parts.length >= 4)
    return {
      url: `https://raw.githubusercontent.com/${parts.join('/')}`,
      source: 'GitHub',
      name: parts.at(-1),
    };
  if (
    (host === 'dropbox.com' && ['s', 'scl', 'sh'].includes(parts[0]!) && parts.length >= 2) ||
    host === 'dl.dropboxusercontent.com'
  ) {
    const key = url.searchParams.get('rlkey');
    return {
      url: `https://${host}/${parts.join('/')}${key ? `?rlkey=${encodeURIComponent(key)}` : ''}`,
      source: 'Dropbox',
      name: parts.length > 2 ? parts.at(-1) : undefined,
    };
  }
  if (host === '1drv.ms' || host === 'onedrive.live.com' || host.endsWith('.sharepoint.com')) {
    if (!parts.length) return null;
    url.hash = '';
    return { url: url.href, source: 'OneDrive' };
  }
  return null;
}

function parse(raw: unknown): URL | null {
  if (typeof raw !== 'string' || !raw || raw.length > URL_MAX) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}
const decoded = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export function fileLink(raw: unknown): FileLink | null {
  const url = parse(raw);
  const found = url && knownFile(url);
  return found ? { ...found, name: found.name ? decoded(found.name) : undefined } : null;
}
export function anyLink(raw: unknown): FileLink | null {
  const known = fileLink(raw);
  if (known) return known;
  const url = parse(raw);
  if (!url) return null;
  url.hash = '';
  return { url: url.href, source: url.hostname.replace(/^www\./, '') };
}

const MARKDOWN = /\[([^\]\n]{1,200})\]\(\s*<?([^)\s>]+)>?\s*\)/g;
const BARE = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>()"'`[\]{}|\\^]+/gi;
const TRAILING = /[.,;:!?*~]+$/;
export function linksIn(text: unknown): FoundLink[] {
  if (typeof text !== 'string') return [];
  const found: FoundLink[] = [];
  for (const match of text.matchAll(MARKDOWN))
    found.push({ raw: match[2]!, label: match[1]!.trim() });
  for (const match of text.replace(MARKDOWN, ' ').matchAll(BARE))
    found.push({ raw: match[0].replace(TRAILING, ''), label: null });
  return found;
}

export function filesGiven({
  reply,
  toolOutputs,
}: {
  reply: unknown;
  toolOutputs: readonly unknown[];
}): Array<Required<FileLink>> {
  const returned = new Set(
    toolOutputs
      .flatMap((output) => linksIn(output))
      .map((link) => fileLink(link.raw)?.url)
      .filter(Boolean),
  );
  const files = new Map<string, Required<FileLink>>();
  for (const link of linksIn(reply)) {
    const file = fileLink(link.raw);
    if (!file || !returned.has(file.url)) continue;
    const name =
      link.label && link.label !== link.raw ? link.label : (files.get(file.url)?.name ?? file.name);
    files.set(file.url, {
      url: file.url,
      source: file.source,
      name: name || `${file.source} file`,
    });
  }
  return [...files.values()];
}

export function createLibraryLinks({
  db,
  now = Date.now,
}: {
  db: DatabaseSync;
  now?: () => number;
}) {
  db.exec(`CREATE TABLE IF NOT EXISTS library_links (id TEXT PRIMARY KEY, account TEXT NOT NULL, botId TEXT NOT NULL, chatId TEXT NOT NULL, entryId TEXT NOT NULL,
    url TEXT NOT NULL, name TEXT NOT NULL, source TEXT NOT NULL, created INTEGER NOT NULL, removed INTEGER, UNIQUE(account, botId, url))`);
  db.exec(
    'CREATE TABLE IF NOT EXISTS library_hidden (account TEXT NOT NULL, artifactId TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(account, artifactId))',
  );
  const live = (account: string, botId: string) =>
    (
      db
        .prepare(
          'SELECT COUNT(*) AS n FROM library_links WHERE account=? AND botId=? AND removed IS NULL',
        )
        .get(account, botId) as { n: number }
    ).n;

  function addLink({
    account,
    botId,
    chatId,
    entryId,
    url,
    name,
    source,
    explicit = false,
  }: LibraryLinkInput) {
    for (const [value, label] of [
      [account, 'account'],
      [botId, 'bot'],
      [chatId, 'chat'],
    ])
      if (typeof value !== 'string' || !value)
        throw new Error(`A Library link needs its ${label}.`);
    const link = explicit ? anyLink(url) : fileLink(url);
    if (!link)
      throw new NotFound(
        explicit ? 'Give an http or https link to the file.' : 'That isn’t a link to a file.',
        400,
      );
    const title =
      String(name ?? '')
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, NAME_MAX) ||
      link.name ||
      `${link.source} file`;
    const where =
      String(source ?? '')
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .trim()
        .slice(0, 60) || link.source;
    db.exec('BEGIN IMMEDIATE');
    try {
      const prior = db
        .prepare('SELECT id, removed FROM library_links WHERE account=? AND botId=? AND url=?')
        .get(account, botId, link.url) as Pick<LibraryLinkRow, 'id' | 'removed'> | undefined;
      let result: LinkOutcome;
      if (prior?.removed != null && !explicit)
        result = { added: false, reason: 'removed', id: prior.id };
      else if (
        (!prior || prior.removed != null) &&
        live(account, botId) >= SAVED_FILES_PER_ACCOUNT
      ) {
        if (explicit)
          throw Object.assign(
            new NotFound(
              `This bot’s Library already holds ${SAVED_FILES_PER_ACCOUNT} linked files of yours. Ask the person to remove some first. Nothing was saved.`,
              400,
            ),
            { apiCode: 'library_full' },
          );
        result = { added: false, reason: 'full' };
      } else if (prior) {
        db.prepare(
          'UPDATE library_links SET chatId=?, entryId=?, name=?, source=?, created=?, removed=NULL WHERE id=?',
        ).run(chatId, String(entryId ?? ''), title, where, now(), prior.id);
        result = { added: true, id: prior.id, moved: true };
      } else {
        const id = `${LINK_PREFIX}${randomUUID()}`;
        db.prepare('INSERT INTO library_links VALUES (?,?,?,?,?,?,?,?,?,NULL)').run(
          id,
          account,
          botId,
          chatId,
          String(entryId ?? ''),
          link.url,
          title,
          where,
          now(),
        );
        result = { added: true, id };
      }
      db.exec('COMMIT');
      return { ...result, url: link.url, name: title, source: where };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function remove({ account, id }: { account: string; id: string }) {
    const removed =
      db
        .prepare('UPDATE library_links SET removed=? WHERE id=? AND account=? AND removed IS NULL')
        .run(now(), id, account).changes > 0;
    return { id, removed };
  }
  function list(botId: string, account: string, limit = 500) {
    return (
      db
        .prepare(
          'SELECT id, account, chatId, url, name, source, created FROM library_links WHERE botId=? AND removed IS NULL ORDER BY created DESC, rowid DESC LIMIT ?',
        )
        .all(botId, limit) as Array<
        Pick<LibraryLinkRow, 'id' | 'account' | 'chatId' | 'url' | 'name' | 'source' | 'created'>
      >
    ).map(({ account: owner, ...row }) => ({
      ...row,
      kind: 'link',
      jobId: '',
      bytes: 0,
      ...(owner === account ? { mine: true } : {}),
    }));
  }
  function hideJobFile({
    account,
    id,
    canSee,
  }: {
    account: string;
    id: string;
    canSee: (account: string, chatId: string) => boolean;
  }) {
    const job = db
      .prepare(
        'SELECT j.requester, j.chatId FROM artifacts a JOIN execution_jobs j ON j.id=a.jobId WHERE a.id=?',
      )
      .get(id) as { requester: string | null; chatId: string } | undefined;
    if (!job || job.requester !== account || !canSee(account, job.chatId))
      return { id, removed: false };
    return {
      id,
      removed:
        db.prepare('INSERT OR IGNORE INTO library_hidden VALUES (?,?,?)').run(account, id, now())
          .changes > 0,
    };
  }
  function savedFiles(account: string, botId: string, chatId: string) {
    const rows = db
      .prepare(
        'SELECT a.id AS artifactId,a.name FROM artifact_saves s JOIN artifacts a ON a.id=s.artifactId WHERE s.account=? AND s.botId=? AND s.chatId=? ORDER BY a.created DESC,a.id',
      )
      .all(account, botId, chatId) as { artifactId: string; name: string }[];
    return rows;
  }
  function deliver(
    account: string,
    botId: string,
    chatId: string,
    args: { name: string; artifactId?: string },
  ) {
    const files = savedFiles(account, botId, chatId);
    if (!args.artifactId)
      return {
        matches: files
          .filter((file) => file.name.toLowerCase().includes(args.name.toLowerCase()))
          .slice(0, 12),
        notice: 'Choose the matching name and artifactId. Nothing was delivered yet.',
      };
    const file = files.find((row) => row.artifactId === args.artifactId && row.name === args.name);
    if (file)
      return {
        deliveredArtifactId: file.artifactId,
        notice: 'The original file is available with this reply.',
      };
    const job = db
      .prepare(
        'SELECT 1 FROM artifacts a JOIN execution_jobs j ON j.id=a.jobId WHERE a.id=? AND j.chatId=? AND j.botId=? AND j.requester=?',
      )
      .get(args.artifactId, chatId, botId, account);
    if (job)
      return {
        saved: true,
        alreadyInLibrary: true,
        notice: 'That job file is already in the Library.',
      };
    throw new Error('That file is not available in this chat. Check the saved filename and ID.');
  }
  function jobFilesFor(account: string, ids: readonly string[]) {
    const list = JSON.stringify(ids);
    const hidden = new Set(
      (
        db
          .prepare(
            'SELECT artifactId AS id FROM library_hidden WHERE account=? AND artifactId IN (SELECT value FROM json_each(?))',
          )
          .all(account, list) as Array<{ id: string }>
      ).map((row) => row.id),
    );
    const removable = new Set(
      (
        db
          .prepare(
            'SELECT a.id FROM artifacts a JOIN execution_jobs j ON j.id=a.jobId WHERE j.requester=? AND a.id IN (SELECT value FROM json_each(?))',
          )
          .all(account, list) as Array<{ id: string }>
      ).map((row) => row.id),
    );
    return { hidden, removable };
  }
  return {
    addLink,
    remove,
    list,
    hideJobFile,
    savedFiles,
    deliver,
    jobFilesFor,
    isLink: (id: unknown) => typeof id === 'string' && id.startsWith(LINK_PREFIX),
  };
}
