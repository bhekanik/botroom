import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export const TOKEN_SCOPES = Object.freeze(['read', 'chat']);
export const TOKEN_DEFAULT_DAYS = 7;
export const TOKEN_MAX_DAYS = 30;
export const TOKEN_MAX_HOURS = 24;
export const TOKEN_FRESH_MS = 5 * 60_000;
const LAST_USED_EVERY_MS = 60_000;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const NAME_MAX = 60;
const SECRET = /^brt_[A-Za-z0-9_-]{43}$/;

export type TokenRow = {
  id: string;
  account: string;
  name: string;
  digest: string;
  scopes: string;
  bots: string | null;
  created: number;
  expires: number;
  lastUsed: number | null;
  revoked: number | null;
};
export type TokenLifetime = 'revoked' | 'expired' | 'live';
export type TokenInput = {
  name?: unknown;
  scopes?: unknown;
  bots?: unknown;
  days?: unknown;
  hours?: unknown;
};
export type TokenView = {
  id: string;
  name: string;
  scopes: string[];
  bots: string[] | null;
  created: number;
  expires: number;
  lastUsed: number | null;
  expired: boolean;
};
export type PresentedToken = Readonly<{
  id: string;
  name: string;
  scopes: readonly string[];
  bots: readonly string[] | null;
}>;
export type TokenRefusal = { code: string; message: string };

const digestOf = (value: string) => createHash('sha256').update(value).digest('hex');

export const tokenLifetime = (
  row: Pick<TokenRow, 'revoked' | 'expires'>,
  now: number,
): TokenLifetime => (row.revoked !== null ? 'revoked' : row.expires <= now ? 'expired' : 'live');
const TOKEN_REFUSALS = Object.freeze({
  expired: Object.freeze({ code: 'token_expired', message: 'This token expired' }),
  revoked: Object.freeze({ code: 'token_revoked', message: 'This token was revoked' }),
});

export class TokenInputError extends Error {
  declare code: string;
  constructor(message: string, code = 'invalid_input') {
    super(message);
    this.code = code;
  }
}

export const bearerSecret = (headers: { get(name: string): string | null }) => {
  const header = headers.get('authorization');
  if (header === null) return undefined;
  const match = /^Bearer (\S+)$/.exec(header);
  return match && SECRET.test(match[1]!) ? match[1]! : null;
};

export class PersonalTokens {
  #db: DatabaseSync;
  #now: () => number;
  #listeners = new Set<(tokenId: string) => void>();
  constructor(db: DatabaseSync, { now = Date.now }: { now?: () => number } = {}) {
    this.#db = db;
    this.#now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS personal_token (
      id TEXT PRIMARY KEY, account TEXT NOT NULL, name TEXT NOT NULL, digest TEXT NOT NULL UNIQUE,
      scopes TEXT NOT NULL, bots TEXT, created INTEGER NOT NULL, expires INTEGER NOT NULL, lastUsed INTEGER, revoked INTEGER
    ) STRICT;
    CREATE INDEX IF NOT EXISTS personal_token_account ON personal_token(account);
    CREATE TABLE IF NOT EXISTS personal_token_operation (
      tokenId TEXT NOT NULL, operationId TEXT NOT NULL, PRIMARY KEY(tokenId, operationId)
    ) STRICT`);
  }

  view(row: TokenRow): TokenView {
    return {
      id: row.id,
      name: row.name,
      scopes: JSON.parse(row.scopes) as string[],
      bots: row.bots === null ? null : (JSON.parse(row.bots) as string[]),
      created: row.created,
      expires: row.expires,
      lastUsed: row.lastUsed,
      expired: tokenLifetime(row, this.#now()) === 'expired',
    };
  }

  create(
    account: string,
    input: TokenInput,
    visible: (botId: string) => boolean,
  ): TokenView & { token: string } {
    if (
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input) ||
      Object.keys(input).some((key) => !['name', 'scopes', 'bots', 'days', 'hours'].includes(key))
    ) {
      throw new TokenInputError('Send a name, scopes, bots and days (or hours).');
    }
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > NAME_MAX)
      throw new TokenInputError(`Name the token in 1 to ${NAME_MAX} characters.`);
    const scopes = input.scopes;
    if (
      !Array.isArray(scopes) ||
      !scopes.length ||
      scopes.some((scope) => typeof scope !== 'string')
    )
      throw new TokenInputError('Choose what the token may do: read, chat, or both.');
    if (scopes.includes('approve'))
      throw new TokenInputError(
        'A token cannot approve a card. Decide a card in the app, where you can see what it does.',
        'scope_unavailable',
      );
    if (scopes.some((scope) => !TOKEN_SCOPES.includes(scope)))
      throw new TokenInputError('A token may read or chat. Nothing else.', 'scope_unavailable');
    if (input.hours !== undefined && input.days !== undefined)
      throw new TokenInputError('Give days or hours, not both.');
    const hours = input.hours as number | undefined;
    if (hours !== undefined && (!Number.isInteger(hours) || hours < 1 || hours > TOKEN_MAX_HOURS))
      throw new TokenInputError(`A token that lasts hours lasts 1 to ${TOKEN_MAX_HOURS}.`);
    const days = (input.days ?? TOKEN_DEFAULT_DAYS) as number;
    if (hours === undefined && (!Number.isInteger(days) || days < 1 || days > TOKEN_MAX_DAYS))
      throw new TokenInputError(`A token lasts 1 to ${TOKEN_MAX_DAYS} days.`);
    let bots = (input.bots ?? null) as string[] | null;
    if (bots !== null) {
      if (!Array.isArray(bots) || !bots.length || bots.some((id) => typeof id !== 'string' || !id))
        throw new TokenInputError('Name at least one bot, or choose all your bots.');
      bots = [...new Set(bots)];
      if (!bots.every(visible))
        throw new TokenInputError('A token can name only bots you can see.');
    }
    const id = randomBytes(6).toString('hex'),
      secret = `brt_${randomBytes(32).toString('base64url')}`,
      at = this.#now();
    this.#db
      .prepare(
        'INSERT INTO personal_token(id,account,name,digest,scopes,bots,created,expires) VALUES (?,?,?,?,?,?,?,?)',
      )
      .run(
        id,
        account,
        name,
        digestOf(secret),
        JSON.stringify([...new Set(scopes)].sort()),
        bots === null ? null : JSON.stringify(bots),
        at,
        at + (hours === undefined ? days * DAY_MS : hours * HOUR_MS),
      );
    return {
      token: secret,
      ...this.view(this.#db.prepare('SELECT * FROM personal_token WHERE id=?').get(id) as TokenRow),
    };
  }

  list(account: string): TokenView[] {
    return (
      this.#db
        .prepare(
          'SELECT * FROM personal_token WHERE account=? AND revoked IS NULL ORDER BY created DESC',
        )
        .all(account) as TokenRow[]
    ).map((row) => this.view(row));
  }

  revoke(account: string, id: unknown) {
    const result = this.#db
      .prepare('UPDATE personal_token SET revoked=? WHERE id=? AND account=? AND revoked IS NULL')
      .run(this.#now(), String(id), account);
    if (Number(result.changes) !== 1) return false;
    const errors: unknown[] = [];
    for (const listener of this.#listeners) {
      try {
        listener(String(id));
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) throw errors[0];
    return true;
  }

  onRevoke(listener: (tokenId: string) => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  authenticate(
    secret: string,
    touch = true,
  ): { row: TokenRow; token: PresentedToken } | { refusal: TokenRefusal } | null {
    const row = this.#db
      .prepare('SELECT * FROM personal_token WHERE digest=?')
      .get(digestOf(secret)) as TokenRow | undefined;
    if (!row) return null;
    const at = this.#now(),
      lifetime = tokenLifetime(row, at);
    if (lifetime !== 'live') return { refusal: { ...TOKEN_REFUSALS[lifetime] } };
    if (touch && (row.lastUsed === null || at - row.lastUsed >= LAST_USED_EVERY_MS))
      this.#db.prepare('UPDATE personal_token SET lastUsed=? WHERE id=?').run(at, row.id);
    return {
      row,
      token: Object.freeze({
        id: row.id,
        name: row.name,
        scopes: Object.freeze(JSON.parse(row.scopes) as string[]),
        bots: row.bots === null ? null : Object.freeze(JSON.parse(row.bots) as string[]),
      }),
    };
  }

  recordOperation(tokenId: string, operationId: string) {
    this.#db
      .prepare('INSERT OR IGNORE INTO personal_token_operation VALUES (?,?)')
      .run(tokenId, operationId);
  }
  madeOperation(tokenId: string, operationId: string) {
    return !!this.#db
      .prepare('SELECT 1 FROM personal_token_operation WHERE tokenId=? AND operationId=?')
      .get(tokenId, operationId);
  }
}
