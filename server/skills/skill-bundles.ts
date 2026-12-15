import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir,
  writeFile,
  rename,
  readFile,
  readdir,
  stat,
  unlink,
  utimes,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';
import { mb } from './skill-import.ts';
import type { SkillFileKind, SkillZip, SkippedFile } from './skill-import.ts';

export type SkillMetadata = Record<string, unknown>;
export type BundleFile = {
  path: string;
  kind: SkillFileKind;
  text: boolean;
  bytes: number;
  sha256: string;
};
export type BundleFileRow = Omit<BundleFile, 'text'> & { text: number };
export type ParsedSkill = {
  name: string;
  description: string;
  body: string;
  metadata: SkillMetadata;
  warnings: string[];
};
export type ImportManifest = ParsedSkill & { files: BundleFile[]; skipped: SkippedFile[] };
type ImportRow = {
  id: string;
  account: string;
  manifest: string;
  bytes: number;
  created: number;
  expires: number;
};

const MIB = 1024 * 1024;
export const BUNDLE_LIMITS = Object.freeze({
  account: 250 * MIB,
  staged: 3,
  stagedMs: 3600_000,
  listed: 300,
  read: 32 * 1024,
  sweepGraceMs: 3600_000,
});
const SHA = /^[a-f0-9]{64}$/;
const IMPORT_ID = /^[a-f0-9-]{36}$/;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const fail: (message: string) => never = (message) => {
  throw new Error(message);
};

export class SkillBundles {
  declare db: DatabaseSync;
  declare directory: string | null;
  constructor(store: Pick<Store, 'db'>, directory?: string | null) {
    this.db = store.db;
    this.directory =
      directory ?? (this.db.location() ? join(dirname(this.db.location()!), 'skill-files') : null);
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS user_skill_bundle_files(skillId TEXT NOT NULL,n INTEGER NOT NULL,path TEXT NOT NULL,kind TEXT NOT NULL,text INTEGER NOT NULL,bytes INTEGER NOT NULL,sha256 TEXT NOT NULL,PRIMARY KEY(skillId,n,path));
      CREATE TABLE IF NOT EXISTS user_skill_version_meta(skillId TEXT NOT NULL,n INTEGER NOT NULL,metadata TEXT NOT NULL,PRIMARY KEY(skillId,n));
      CREATE TABLE IF NOT EXISTS user_skill_imports(id TEXT PRIMARY KEY,account TEXT NOT NULL,manifest TEXT NOT NULL,bytes INTEGER NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL);`);
  }

  blobPath(hash: string): string {
    if (!this.directory || !SHA.test(hash)) fail('Skill file storage is unavailable.');
    return join(this.directory, hash);
  }
  async put(bytes: Uint8Array): Promise<string> {
    const hash = sha256(bytes),
      path = this.blobPath(hash);
    await mkdir(this.directory!, { recursive: true, mode: 0o700 });
    if (
      await utimes(path, new Date(), new Date()).then(
        () => true,
        () => false,
      )
    )
      return hash;
    const temporary = `${path}.tmp-${randomUUID()}`;
    await writeFile(temporary, bytes, { mode: 0o600 });
    await rename(temporary, path);
    return hash;
  }
  async bytes(hash: string): Promise<Buffer> {
    const bytes = await readFile(this.blobPath(hash)).catch(() =>
      fail('This skill file is missing from storage.'),
    );
    if (sha256(bytes) !== hash) fail('This skill file failed its integrity check.');
    return bytes;
  }

  usage(account: string, now = Date.now()): number {
    const kept = (
      this.db
        .prepare(
          'SELECT COALESCE(SUM(bytes),0) AS n FROM (SELECT DISTINCT f.sha256,f.bytes FROM user_skill_bundle_files f JOIN user_skills s ON s.id=f.skillId WHERE s.account=?)',
        )
        .get(account) as { n: number }
    ).n;
    const staged = (
      this.db
        .prepare(
          'SELECT COALESCE(SUM(bytes),0) AS n FROM user_skill_imports WHERE account=? AND expires>?',
        )
        .get(account, now) as { n: number }
    ).n;
    return kept + staged;
  }

  async stage(account: string, parsed: ParsedSkill, read: SkillZip, now = Date.now()) {
    if (this.db.prepare('DELETE FROM user_skill_imports WHERE expires<=?').run(now).changes)
      await this.sweep(now);
    const waiting = this.db
      .prepare('SELECT id FROM user_skill_imports WHERE account=? ORDER BY created DESC,rowid DESC')
      .all(account) as { id: string }[];
    for (const { id } of waiting.slice(BUNDLE_LIMITS.staged - 1)) this.consume(id);
    const used = this.usage(account, now);
    if (used + read.total > BUNDLE_LIMITS.account)
      fail(
        `This skill’s files are ${mb(read.total)}, and your skills already use ${mb(used)} of ${mb(BUNDLE_LIMITS.account)}.`,
      );
    const files: BundleFile[] = [];
    for (const file of read.files)
      files.push({
        path: file.path,
        kind: file.kind,
        text: file.text !== null,
        bytes: file.bytes.length,
        sha256: await this.put(file.bytes),
      });
    const id = randomUUID(),
      manifest: ImportManifest = { ...parsed, files, skipped: read.skipped };
    this.db
      .prepare('INSERT INTO user_skill_imports VALUES (?,?,?,?,?,?)')
      .run(id, account, JSON.stringify(manifest), read.total, now, now + BUNDLE_LIMITS.stagedMs);
    return {
      importId: id,
      ...manifest,
      files: files.map(({ path, kind, text, bytes }) => ({ path, kind, text, bytes })),
    };
  }
  staged(account: string, id: unknown, now = Date.now()): ImportManifest {
    const row =
      typeof id === 'string' && IMPORT_ID.test(id)
        ? (this.db
            .prepare('SELECT * FROM user_skill_imports WHERE id=? AND account=? AND expires>?')
            .get(id, account, now) as ImportRow | undefined)
        : null;
    if (!row) fail('This import expired or isn’t yours. Choose the zip or folder again.');
    return JSON.parse(row.manifest) as ImportManifest;
  }
  consume(id: string): void {
    this.db.prepare('DELETE FROM user_skill_imports WHERE id=?').run(id);
  }

  attach(skillId: string, n: number, files: BundleFile[], metadata: SkillMetadata): void {
    const insert = this.db.prepare('INSERT INTO user_skill_bundle_files VALUES (?,?,?,?,?,?,?)');
    for (const f of files)
      insert.run(skillId, n, f.path, f.kind, f.text ? 1 : 0, f.bytes, f.sha256);
    if (metadata && Object.keys(metadata).length)
      this.db
        .prepare('INSERT INTO user_skill_version_meta VALUES (?,?,?)')
        .run(skillId, n, JSON.stringify(metadata));
  }
  carry(skillId: string, from: number, to: number): void {
    this.db
      .prepare(
        'INSERT INTO user_skill_bundle_files SELECT skillId,?,path,kind,text,bytes,sha256 FROM user_skill_bundle_files WHERE skillId=? AND n=?',
      )
      .run(to, skillId, from);
    this.db
      .prepare(
        'INSERT INTO user_skill_version_meta SELECT skillId,?,metadata FROM user_skill_version_meta WHERE skillId=? AND n=?',
      )
      .run(to, skillId, from);
  }
  files(skillId: string, n: number): BundleFile[] {
    return (
      this.db
        .prepare(
          'SELECT path,kind,text,bytes,sha256 FROM user_skill_bundle_files WHERE skillId=? AND n=? ORDER BY path',
        )
        .all(skillId, n) as BundleFileRow[]
    ).map((r) => ({ ...r, text: r.text === 1 }));
  }
  metadata(skillId: string, n: number): SkillMetadata {
    const row = this.db
      .prepare('SELECT metadata FROM user_skill_version_meta WHERE skillId=? AND n=?')
      .get(skillId, n) as { metadata: string } | undefined;
    return row ? (JSON.parse(row.metadata) as SkillMetadata) : {};
  }
  file(skillId: string, n: number, path: string): BundleFileRow | null {
    return (
      (this.db
        .prepare(
          'SELECT path,kind,text,bytes,sha256 FROM user_skill_bundle_files WHERE skillId=? AND n=? AND path=?',
        )
        .get(skillId, n, path) as BundleFileRow | undefined) ?? null
    );
  }

  async sweep(now = Date.now()): Promise<number> {
    this.db.prepare('DELETE FROM user_skill_imports WHERE expires<=?').run(now);
    if (!this.directory) return 0;
    const names = await readdir(this.directory).catch((error) =>
      error.code === 'ENOENT' ? [] : Promise.reject(error),
    );
    const kept = new Set(
      (
        this.db.prepare('SELECT DISTINCT sha256 FROM user_skill_bundle_files').all() as {
          sha256: string;
        }[]
      ).map((r) => r.sha256),
    );
    for (const row of this.db.prepare('SELECT manifest FROM user_skill_imports').all() as {
      manifest: string;
    }[])
      for (const f of (JSON.parse(row.manifest) as ImportManifest).files) kept.add(f.sha256);
    let removed = 0;
    for (const name of names) {
      const hash = name.split('.tmp-')[0] as string;
      if (!SHA.test(hash) || kept.has(name)) continue;
      const path = join(this.directory, name),
        info = await stat(path).catch(() => null);
      if (!info || now - info.mtimeMs < BUNDLE_LIMITS.sweepGraceMs) continue;
      await unlink(path).catch(() => {});
      removed++;
    }
    return removed;
  }
}
