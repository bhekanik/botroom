import { randomBytes } from 'node:crypto';
import { readFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { KeyedLock } from '../store/index.ts';
import { createPagePublisher } from './page-publishing.ts';
import { createPageSchema } from './page-schema.ts';
import {
  AUDIT_KEPT_MS,
  DAY,
  DEFAULT_EXPIRY_DAYS,
  EXPIRY_CHOICES,
  GRANT_MS,
  PAGE_ID as ID,
  TITLE_KEPT_MS,
  VISIBILITIES,
  grantOpens,
  pageCommandRefusal,
  pageHash as hash,
  pageId,
  pageMayOpen,
  refusePage as refuse,
} from './page-model.ts';
import type {
  PageAuditRow,
  PageCommand,
  PageGrantKind,
  PageGrantRow,
  PageRow,
  PageVersionRow,
  PageVisibility,
  PagesOptions,
  StoredPageFile,
} from './page-model.ts';

export {
  DEFAULT_EXPIRY_DAYS,
  EXPIRY_CHOICES,
  GRANT_MS,
  PAGE_COMMANDS,
  PAGE_GRANTS,
  PAGE_LIMITS,
  VISIBILITIES,
  grantOpens,
  pageCommandRefusal,
  pageId,
  pageMayOpen,
  pageState,
} from './page-model.ts';
export type {
  PageCommand,
  PageGrantKind,
  PageRow,
  PageSourceFile,
  PageState,
  PageVersionRow,
  PageVisibility,
  PagesOptions,
  PublishInput,
} from './page-model.ts';

export type Pages = ReturnType<typeof createPages>;
export type PageView = ReturnType<Pages['view']>;

export function createPages({
  db,
  directory,
  now = Date.now,
  appOrigin = '',
  pagesHost = '',
  connectionMode = 'local',
  accountActive = () => true,
}: PagesOptions) {
  createPageSchema(db);
  const publishing = new KeyedLock();
  const removedBots = new Set<string>();
  const goneWithBot = () =>
    refuse(
      'The bot that made this page was deleted, and its pages with it. Nothing was published.',
      404,
    );
  const row = (id: string): PageRow | null =>
    (db.prepare('SELECT * FROM pages WHERE id=?').get(id) as PageRow | undefined) ?? null;
  const dirOf = (id: string, version: number | null) => join(directory, id, String(version));
  const audit = (
    page: Pick<PageRow, 'id' | 'account' | 'botId'>,
    event: string,
    {
      version = null,
      detail = null,
      actor = 'person',
    }: { version?: number | null; detail?: string | null; actor?: string } = {},
  ) =>
    db
      .prepare(
        'INSERT INTO page_audit (at, account, botId, pageId, version, event, detail, actor) VALUES (?,?,?,?,?,?,?,?)',
      )
      .run(now(), page.account, page.botId, page.id, version, event, detail, actor);

  const expiryDays = (account: string): number =>
    (
      db.prepare('SELECT expiryDays FROM page_settings WHERE account=?').get(account) as
        | { expiryDays: number }
        | undefined
    )?.expiryDays ?? DEFAULT_EXPIRY_DAYS;
  const link = (id: string) =>
    pagesHost
      ? `${appOrigin.startsWith('http:') ? 'http' : 'https'}://${id}.${pagesHost}/`
      : `${appOrigin}/p/${id}/`;

  const versionRows = (id: string) =>
    db
      .prepare('SELECT * FROM page_versions WHERE pageId=? ORDER BY version DESC')
      .all(id) as PageVersionRow[];
  const versionView = (version: PageVersionRow, current: number | undefined) => ({
    version: version.version,
    created: version.created,
    bytes: version.bytes,
    marked: version.marked === 1,
    scriptsOff: version.marked === 1 && version.scriptsOnAt === null,
    scriptsOnAt: version.scriptsOnAt,
    current: version.version === current,
  });
  const view = (page: PageRow, { versions = false } = {}) => {
    const current = db
      .prepare('SELECT marked, scriptsOnAt FROM page_versions WHERE pageId=? AND version=?')
      .get(page.id, page.currentVersion) as
      | Pick<PageVersionRow, 'marked' | 'scriptsOnAt'>
      | undefined;
    return {
      id: page.id,
      botId: page.botId,
      chatId: page.chatId,
      title: page.title,
      visibility: page.visibility,
      version: page.currentVersion,
      keep: page.keep === 1,
      expiresAt: page.expiresAt,
      created: page.created,
      updated: page.updated,
      removed: page.removed,
      removedReason: page.removedReason,
      link: link(page.id),
      fromCall: page.fromCall,
      scriptsOff: current ? current.marked === 1 && current.scriptsOnAt === null : false,
      ...(versions
        ? { versions: versionRows(page.id).map((v) => versionView(v, page.currentVersion)) }
        : {}),
    };
  };

  async function remove(
    page: PageRow,
    reason: 'deleted' | 'expired',
    { actor }: { actor: string },
  ): Promise<boolean> {
    db.exec('BEGIN IMMEDIATE');
    try {
      const changed = db
        .prepare(
          'UPDATE pages SET removed=?, removedReason=?, title=? WHERE id=? AND removed IS NULL',
        )
        .run(now(), reason, reason === 'deleted' ? '' : page.title, page.id).changes;
      if (!changed) {
        db.exec('ROLLBACK');
        return false;
      }
      db.prepare('DELETE FROM page_versions WHERE pageId=?').run(page.id);
      db.prepare('DELETE FROM page_grants WHERE pageId=?').run(page.id);
      audit(page, reason === 'deleted' ? 'delete' : 'expire', { actor });
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
    await rm(join(directory, page.id), { recursive: true, force: true });
    return true;
  }

  async function current(id: string): Promise<PageRow | null> {
    let page = row(id);
    if (page && pageCommandRefusal('expire', page, now()) === null) {
      await remove(page, 'expired', { actor: 'system' });
      page = row(id);
    }
    return page;
  }

  const owned = (account: string, id: string): PageRow => {
    const page = pageId(id) ? row(id) : null;
    if (!page || page.account !== account) throw refuse('Page not found.', 404);
    return page;
  };
  const live = (account: string, id: string, command: PageCommand): PageRow => {
    const page = owned(account, id);
    const refused = pageCommandRefusal(command, page, now());
    if (refused) throw refused;
    return page;
  };

  const publish = createPagePublisher({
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
  });

  function setVisibility(account: string, id: string, visibility: unknown) {
    const page = live(account, id, 'set_visibility');
    if (visibility === 'public') throw refuse('A public page is not available yet.');
    if (!VISIBILITIES.includes(visibility as PageVisibility))
      throw refuse('Choose who can open the page: owner, household or network.');
    if (visibility === 'network' && connectionMode === 'https')
      throw refuse(
        'This install is reachable from the internet, so “anyone on this network” would mean anyone. Choose owner or household.',
      );
    if (page.visibility === visibility) return view(page);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE pages SET visibility=? WHERE id=?').run(
        visibility as PageVisibility,
        page.id,
      );
      db.prepare('DELETE FROM page_grants WHERE pageId=? AND (account IS NULL OR account<>?)').run(
        page.id,
        page.account,
      );
      audit(page, 'visibility', { detail: visibility as PageVisibility });
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
    return view(row(page.id) as PageRow);
  }

  function setKeep(account: string, id: string, keep: boolean) {
    const page = live(account, id, 'keep');
    const t = now();
    db.prepare('UPDATE pages SET keep=?, expiresAt=? WHERE id=?').run(
      keep ? 1 : 0,
      keep ? null : t + expiryDays(account) * DAY,
      page.id,
    );
    return view(row(page.id) as PageRow);
  }

  function setScripts(account: string, id: string, version: number, on: boolean) {
    const page = live(account, id, 'set_scripts');
    const found = Number.isInteger(version)
      ? (db
          .prepare('SELECT * FROM page_versions WHERE pageId=? AND version=?')
          .get(page.id, version) as PageVersionRow | undefined)
      : null;
    if (!found) throw refuse('That version is not on this page.', 404);
    if (found.marked === 0)
      throw refuse('This version already runs scripts: the bot did not read outside content.');
    if ((found.scriptsOnAt !== null) === on) return view(page, { versions: true });
    db.prepare(
      'UPDATE page_versions SET scriptsOnBy=?, scriptsOnAt=? WHERE pageId=? AND version=?',
    ).run(on ? account : null, on ? now() : null, page.id, version);
    audit(page, on ? 'scripts_on' : 'scripts_off', { version });
    return view(page, { versions: true });
  }

  async function deletePage(account: string, id: string) {
    const page = live(account, id, 'delete');
    await remove(page, 'deleted', { actor: 'person' });
    return view(row(page.id) ?? { ...page, title: '', removed: now(), removedReason: 'deleted' });
  }

  async function removeBot(botId: string): Promise<void> {
    removedBots.add(botId);
    const ids = (
      db.prepare('SELECT id FROM pages WHERE botId=?').all(botId) as { id: string }[]
    ).map((r) => r.id);
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of ids) {
        db.prepare('DELETE FROM page_versions WHERE pageId=?').run(id);
        db.prepare('DELETE FROM page_grants WHERE pageId=?').run(id);
      }
      db.prepare('DELETE FROM pages WHERE botId=?').run(botId);
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
    for (const id of ids) await rm(join(directory, id), { recursive: true, force: true });
  }

  const mayOpen = (page: PageRow, account: string | null) =>
    pageMayOpen(page, account, accountActive);
  const mayManage = (page: PageRow, account: string | null) =>
    account !== null && page.account === account && accountActive(account);

  const mint = (
    kind: PageGrantKind,
    {
      pageId: id,
      version = null,
      account = null,
    }: { pageId: string; version?: number | null; account?: string | null },
  ) => {
    const token = randomBytes(24).toString('base64url');
    db.prepare(
      'INSERT INTO page_grants (tokenHash, pageId, version, account, kind, expires) VALUES (?,?,?,?,?,?)',
    ).run(hash(token), id, version, account, kind, now() + GRANT_MS[kind]);
    return token;
  };
  const find = (kind: PageGrantKind, token: unknown, id?: string): PageGrantRow | null => {
    if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
    const grant = db
      .prepare('SELECT * FROM page_grants WHERE tokenHash=? AND kind=?')
      .get(hash(token), kind) as PageGrantRow | undefined;
    return grant && grant.expires > now() && (id === undefined || grant.pageId === id)
      ? grant
      : null;
  };
  const mintHandoff = (account: string, id: string) => {
    const page = pageId(id) ? row(id) : null;
    if (!page || page.removed !== null || !mayOpen(page, account))
      throw refuse('This page is not available to you.', 404);
    return mint('handoff', { pageId: page.id, account });
  };
  const redeemHandoff = (token: unknown, id: string) => {
    if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
    const spent = db
      .prepare(
        "DELETE FROM page_grants WHERE tokenHash=? AND kind='handoff' AND pageId=? RETURNING account, expires",
      )
      .get(hash(token), id) as Pick<PageGrantRow, 'account' | 'expires'> | undefined;
    if (!spent || spent.expires <= now()) return null;
    return mint('cookie', { pageId: id, account: spent.account });
  };
  const cookieAccount = (token: unknown, page: PageRow): string | null => {
    const grant = find('cookie', token, page.id);
    return grant && grantOpens(grant, page, { t: now(), accountActive }) ? grant.account : null;
  };
  const mintContent = (page: PageRow, version: number, account: string | null) =>
    mint('content', { pageId: page.id, version, account });
  const contentGrant = (token: unknown) => {
    const grant = find('content', token);
    const page = grant ? row(grant.pageId) : null;
    return page && grantOpens(grant!, page, { t: now(), accountActive })
      ? { page, version: grant!.version, account: grant!.account, expires: grant!.expires }
      : null;
  };

  const versionRow = (id: string, version: number | null): PageVersionRow | null =>
    (db.prepare('SELECT * FROM page_versions WHERE pageId=? AND version=?').get(id, version) as
      | PageVersionRow
      | undefined) ?? null;
  async function readFileOf(id: string, version: number | null, path: string) {
    const found = versionRow(id, version);
    const entry =
      found && (JSON.parse(found.files) as StoredPageFile[]).find((file) => file.path === path);
    if (!entry) return null;
    try {
      return { ...entry, bytes: await readFile(join(dirOf(id, version), entry.path)) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  const scriptsOn = (version: Pick<PageVersionRow, 'marked' | 'scriptsOnAt'>) =>
    version.marked === 0 || version.scriptsOnAt !== null;

  const list = (account: string, { botId }: { botId?: string } = {}) =>
    (
      db
        .prepare(
          `SELECT * FROM pages WHERE account=?${botId ? ' AND botId=?' : ''} ORDER BY updated DESC`,
        )
        .all(...(botId ? [account, botId] : [account])) as PageRow[]
    ).map((page) => view(page));
  const get = (account: string, id: string) => view(owned(account, id), { versions: true });
  function setExpiryDays(account: string, days: number) {
    if (!EXPIRY_CHOICES.includes(days)) throw refuse(`Choose ${EXPIRY_CHOICES.join(', ')} days.`);
    db.prepare(
      'INSERT INTO page_settings (account, expiryDays) VALUES (?,?) ON CONFLICT(account) DO UPDATE SET expiryDays=excluded.expiryDays',
    ).run(account, days);
    return { expiryDays: days };
  }
  const auditFor = (
    account: string,
    {
      limit = 100,
      canSeeBot = () => true,
    }: { limit?: number; canSeeBot?: (botId: string) => boolean } = {},
  ) =>
    (
      db
        .prepare('SELECT * FROM page_audit WHERE account=? ORDER BY id DESC LIMIT ?')
        .all(account, limit) as PageAuditRow[]
    )
      .filter((item) => canSeeBot(item.botId))
      .map((item) => ({
        id: item.id,
        kind: 'page',
        createdAt: item.at,
        botId: item.botId,
        pageId: item.pageId,
        version: item.version,
        event: item.event,
        detail: item.detail,
        actor: item.actor,
      }));

  async function sweep() {
    const t = now();
    for (const page of db.prepare('SELECT * FROM pages WHERE removed IS NULL').all() as PageRow[])
      if (pageCommandRefusal('expire', page, t) === null)
        await remove(page, 'expired', { actor: 'system' });
    db.prepare(
      "UPDATE pages SET title='' WHERE removed IS NOT NULL AND removed<=? AND title<>''",
    ).run(t - TITLE_KEPT_MS);
    db.prepare('DELETE FROM page_grants WHERE expires<=?').run(t);
    db.prepare('DELETE FROM page_audit WHERE at<=?').run(t - AUDIT_KEPT_MS);
    let names: string[] = [];
    try {
      names = await readdir(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    for (const name of names) {
      const page = ID.test(name) ? row(name) : null;
      if (!page || page.removed !== null)
        await rm(join(directory, name), { recursive: true, force: true });
    }
  }

  const madeFrom = (account: string, chatId: string, callId: string) => {
    const found = db
      .prepare(
        'SELECT * FROM pages WHERE account=? AND chatId=? AND fromCall=? AND removed IS NULL',
      )
      .get(account, chatId, callId) as PageRow | undefined;
    return found ? view(found) : null;
  };
  const networkAllowed = connectionMode !== 'https';
  const publishedBy = (account: string, botId: string, runIds: readonly string[]) =>
    (
      db
        .prepare(`SELECT p.id,p.currentVersion AS version,v.hash,v.bytes FROM pages p
    JOIN page_versions v ON v.pageId=p.id AND v.version=p.currentVersion WHERE p.account=? AND p.botId=? AND p.removed IS NULL
    AND (p.expiresAt IS NULL OR p.expiresAt>?) AND v.runId IN (SELECT value FROM json_each(?))`)
        .all(account, botId, now(), JSON.stringify(runIds)) as {
        id: string;
        version: number;
        hash: string;
        bytes: number;
      }[]
    ).map((page) => ({ ...page, url: link(page.id) }));
  return {
    publish,
    list,
    madeFrom,
    publishedBy,
    networkAllowed,
    get,
    view,
    row,
    current,
    link,
    setVisibility,
    setKeep,
    setScripts,
    delete: deletePage,
    removeBot,
    setExpiryDays,
    expiryDays,
    auditFor,
    sweep,
    mayOpen,
    mayManage,
    mintHandoff,
    redeemHandoff,
    cookieAccount,
    mintContent,
    contentGrant,
    versionRow,
    readFile: readFileOf,
    scriptsOn,
    versions: (id: string) => versionRows(id).map((v) => versionView(v, row(id)?.currentVersion)),
  };
}
