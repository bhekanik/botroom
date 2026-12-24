import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { OwnerStore } from './owner.ts';

export type SignedInSession = {
  id: string;
  userAgent: string;
  createdAt: number;
  lastActiveAt: number;
};

type SessionRow = {
  id: string;
  token: string;
  userAgent: string | null;
  createdAt: number | string;
  updatedAt: number | string;
  expiresAt: number | string;
};

const contextOf = (id: string) => createHash('sha256').update(id).digest('hex');
export const sessionTime = (value: number | string) =>
  typeof value === 'number' ? value : new Date(value).getTime();
export const sessionLive = (expiresAt: number | string, now = Date.now()) =>
  sessionTime(expiresAt) > now;

export function sessionActive(
  db: DatabaseSync,
  owner: Pick<OwnerStore, 'accountKeyOf'>,
  context: string,
  account: string,
): boolean {
  return (
    db
      .prepare(
        'SELECT session.id,session.expiresAt,user.email,user.id AS userId FROM session JOIN user ON user.id=session.userId',
      )
      .all() as { id: string; expiresAt: number | string; email: string; userId: string }[]
  ).some(
    (row) =>
      contextOf(row.id) === context &&
      sessionLive(row.expiresAt) &&
      owner.accountKeyOf({ id: row.userId, email: row.email }) === account,
  );
}

export function readOnlySession(
  db: DatabaseSync,
  headers: Headers,
  secret: string,
  cookieName: string,
  now = Date.now(),
): {
  session: { id: string; createdAt: number | string };
  user: { id: string; name: string; email: string };
} | null {
  const cookies = headers.get('cookie') ?? '';
  let raw: string | null = null;
  for (const part of cookies.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === cookieName) {
      raw = part.slice(eq + 1).trim();
      if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) raw = raw.slice(1, -1);
      break;
    }
  }
  if (!raw) return null;
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const dot = value.lastIndexOf('.');
  if (dot < 1) return null;
  const token = value.slice(0, dot);
  const signature = value.slice(dot + 1);
  if (signature.length !== 44 || !signature.endsWith('=')) return null;
  const actual = Buffer.from(signature, 'utf8');
  const expected = Buffer.from(createHmac('sha256', secret).update(token).digest('base64'), 'utf8');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  const row = db
    .prepare(
      'SELECT session.id, session.createdAt, session.expiresAt, user.id AS userId, user.name, user.email FROM session JOIN user ON user.id=session.userId WHERE session.token=?',
    )
    .get(token) as
    | {
        id: string;
        createdAt: number | string;
        expiresAt: number | string;
        userId: string;
        name: string;
        email: string;
      }
    | undefined;
  if (!row || !sessionLive(row.expiresAt, now)) return null;
  return {
    session: { id: row.id, createdAt: row.createdAt },
    user: { id: row.userId, name: row.name, email: row.email },
  };
}

function rows(db: DatabaseSync, accountId: string) {
  return (
    db
      .prepare(
        'SELECT id, token, userAgent, createdAt, updatedAt, expiresAt FROM session WHERE userId=? ORDER BY updatedAt DESC',
      )
      .all(accountId) as SessionRow[]
  ).filter((row) => sessionLive(row.expiresAt));
}

export function listSessions(db: DatabaseSync, accountId: string): SignedInSession[] {
  return rows(db, accountId).map((row) => {
    const createdAt = sessionTime(row.createdAt);
    return {
      id: contextOf(row.id),
      userAgent: row.userAgent ?? '',
      createdAt,
      lastActiveAt: Math.max(createdAt, sessionTime(row.updatedAt)),
    };
  });
}

type SessionEnder = {
  $context: Promise<{ internalAdapter: { deleteSession(token: string): Promise<void> } }>;
};

export async function revokeSession(
  db: DatabaseSync,
  auth: SessionEnder,
  accountId: string,
  context: string,
): Promise<boolean> {
  const found = rows(db, accountId).find((row) => contextOf(row.id) === context);
  if (!found) return false;
  await (await auth.$context).internalAdapter.deleteSession(found.token);
  return true;
}

export function sessionLabel(userAgent: string): string {
  const app = /^Botroom\/\S+ \((iPhone|iPad|Mac);/.exec(userAgent);
  if (app) return `${app[1]} · Botroom app`;
  const device = /iPhone/.test(userAgent)
    ? 'iPhone'
    : /iPad/.test(userAgent)
      ? 'iPad'
      : /Android/.test(userAgent)
        ? 'Android'
        : /Macintosh/.test(userAgent)
          ? 'Mac'
          : /Windows/.test(userAgent)
            ? 'Windows'
            : /Linux/.test(userAgent)
              ? 'Linux'
              : 'Device';
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Firefox\/|FxiOS\//.test(userAgent)
      ? 'Firefox'
      : /Chrome\/|CriOS\//.test(userAgent)
        ? 'Chrome'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : null;
  if (!browser) return device === 'Device' ? 'Unknown device' : device;
  return `${device} · ${browser}`;
}
