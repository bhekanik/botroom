import { createHash, randomUUID } from 'node:crypto';
import { required, NotFound } from '../access/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';
import type { PiEntry } from './record/pi-entry.ts';

type ArtifactSaveRow = {
  artifactId: string;
  botId: string;
  chatId: string;
  entryId: string;
  account: string;
  key: string;
};
export type SaveInput = {
  account: string;
  chatId: string;
  entryId: unknown;
  name?: unknown;
  text?: string;
  bytes?: Buffer;
  requesterOnly?: boolean;
  actionId: unknown;
  assertCurrent?: () => void;
};
export type SavedFile = { id: string; name: string; replayed: boolean };
export type SavedFilesDeps = {
  db: DatabaseSync;
  monitor: (chatId: string) => Promise<{ entries: PiEntry[] }> | { entries: PiEntry[] };
  store: Pick<Store, 'chat'>;
};

export const SAVED_FILE_MAX_BYTES = 256 * 1024;
export const SAVED_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const SAVED_FILES_PER_ACCOUNT = 200;
const NAME_MAX = 100;

function safeFileName(name: unknown, fallback = 'message.md'): string {
  const cleaned = String(name ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\- ]+/, '')
    .trim();
  if (!cleaned) return fallback;
  const dot = cleaned.lastIndexOf('.');
  const given = dot > 0 ? cleaned.slice(dot + 1) : '';
  const extension = /^[A-Za-z0-9]{1,10}$/.test(given) ? `.${given}` : '.md';
  const stem = (extension === '.md' && given !== 'md' ? cleaned : cleaned.slice(0, dot)).replace(
    /\.+$/,
    '',
  );
  return `${stem.slice(0, NAME_MAX - extension.length)}${extension}`;
}

export function libraryFileKind(jobId: unknown): 'job' | 'computer' | 'message' {
  if (typeof jobId !== 'string') return 'job';
  if (jobId.startsWith('saved:computer:')) return 'computer';
  return jobId.startsWith('saved:') ? 'message' : 'job';
}

function saveContentRefusal({ bytes, text }: { bytes?: unknown; text?: unknown }): NotFound | null {
  if (bytes !== undefined) {
    if (!Buffer.isBuffer(bytes) || !bytes.length)
      return new NotFound('There is nothing to save.', 400);
    if (bytes.length > SAVED_IMAGE_MAX_BYTES)
      return new NotFound('That picture is too large to save (10 MB at most).', 400);
    return null;
  }
  if (typeof text !== 'string' || !text.trim())
    return new NotFound('There is nothing to save.', 400);
  if (Buffer.byteLength(text) > SAVED_FILE_MAX_BYTES)
    return new NotFound('That is too large to save (256 KB at most).', 400);
  return null;
}

export function createSavedFiles({ db, monitor, store }: SavedFilesDeps) {
  const inflight = new Map<string, Promise<SavedFile>>();
  async function save({
    account,
    chatId,
    entryId,
    name,
    text,
    bytes,
    requesterOnly,
    actionId,
    assertCurrent = () => {},
  }: SaveInput): Promise<SavedFile> {
    required(actionId, 'Action ID', 160);
    const refusal = saveContentRefusal({ bytes, text });
    if (refusal) throw refusal;
    if (typeof entryId !== 'string' && !Number.isSafeInteger(entryId))
      throw new NotFound('Choose the message to save.', 400);
    const chat = store.chat(chatId);
    const key = `${account}\u0000${actionId}`;
    const existing = (row: ArtifactSaveRow): SavedFile => ({
      id: row.artifactId,
      name:
        (
          db.prepare('SELECT name FROM artifacts WHERE id=?').get(row.artifactId) as
            | { name: string }
            | undefined
        )?.name ?? '',
      replayed: true,
    });
    const prior = () =>
      db.prepare('SELECT * FROM artifact_saves WHERE key=?').get(key) as
        | ArtifactSaveRow
        | undefined;
    const replay = prior();
    if (replay && replay.chatId === chatId && replay.entryId === String(entryId)) {
      assertCurrent();
      return existing(replay);
    }
    if (!(await monitor(chatId)).entries.some((entry) => String(entry.id) === String(entryId)))
      throw new NotFound('That message isn’t in this chat any more.', 400);
    assertCurrent();
    const landed = prior();
    if (landed) return existing(landed);
    if (
      (
        db
          .prepare('SELECT COUNT(*) AS n FROM artifact_saves WHERE botId=? AND account=?')
          .get(chat.botId, account) as { n: number }
      ).n >= SAVED_FILES_PER_ACCOUNT
    )
      throw Object.assign(
        new NotFound(
          `You have saved ${SAVED_FILES_PER_ACCOUNT} messages to this bot’s Library already. Remove some first.`,
          400,
        ),
        { apiCode: 'library_full' },
      );
    const data = bytes ?? Buffer.from(text!, 'utf8'),
      id = randomUUID(),
      file = safeFileName(name);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)').run(
        id,
        requesterOnly ? `saved:private:${id}` : `saved:${id}`,
        file,
        data.length,
        createHash('sha256').update(data).digest('hex'),
        data,
        Date.now(),
      );
      db.prepare('INSERT INTO artifact_saves VALUES (?,?,?,?,?,?)').run(
        id,
        chat.botId,
        chatId,
        String(entryId),
        account,
        key,
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { id, name: file, replayed: false };
  }
  function remove({ account, id }: { account: string; id: unknown }) {
    if (typeof id !== 'string' || !id || id.length > 200)
      throw new NotFound('Choose the file to remove.', 400);
    db.exec('BEGIN IMMEDIATE');
    try {
      const mine =
        db.prepare('DELETE FROM artifact_saves WHERE artifactId=? AND account=?').run(id, account)
          .changes > 0;
      if (
        mine &&
        libraryFileKind(
          (
            db.prepare('SELECT jobId FROM artifacts WHERE id=?').get(id) as
              | { jobId: string }
              | undefined
          )?.jobId,
        ) !== 'job'
      )
        db.prepare('DELETE FROM artifacts WHERE id=?').run(id);
      db.exec('COMMIT');
      return { id, removed: mine };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function ownedBy(account: string, ids: readonly string[]): Set<string> {
    const mine = new Set(
      (
        db.prepare('SELECT artifactId FROM artifact_saves WHERE account=?').all(account) as Array<
          Pick<ArtifactSaveRow, 'artifactId'>
        >
      ).map((row) => row.artifactId),
    );
    return new Set(ids.filter((id) => mine.has(id)));
  }
  return {
    remove,
    ownedBy,
    save(input: SaveInput): Promise<SavedFile> {
      const key = `${input.account}\u0000${input.actionId}`;
      const running = inflight.get(key) ?? save(input).finally(() => inflight.delete(key));
      inflight.set(key, running);
      return running;
    },
  };
}
