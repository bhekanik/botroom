import type { DatabaseSync } from 'node:sqlite';
import type { AccessInput } from './accounts.ts';

export async function recordPasskeyOrigins(
  db: DatabaseSync,
  pathname: string,
  input: AccessInput,
  response: Response,
  origin: string,
): Promise<Response> {
  const tag = db.prepare('INSERT OR REPLACE INTO passkey_origin(passkeyId, origin) VALUES (?, ?)');
  if (pathname.endsWith('/verify-registration')) {
    const created: { id?: unknown } | null = await response
      .clone()
      .json()
      .catch(() => null);
    if (typeof created?.id === 'string') tag.run(created.id, origin);
    return response;
  }
  if (pathname.endsWith('/verify-authentication')) {
    const credential = input?.response?.id;
    const known =
      typeof credential === 'string'
        ? (db.prepare('SELECT id FROM passkey WHERE credentialID=?').get(credential) as
            | { id: string }
            | undefined)
        : null;
    if (known)
      db.prepare('INSERT OR IGNORE INTO passkey_origin(passkeyId, origin) VALUES (?, ?)').run(
        known.id,
        origin,
      );
    return response;
  }
  if (pathname.endsWith('/delete-passkey'))
    db.exec('DELETE FROM passkey_origin WHERE passkeyId NOT IN (SELECT id FROM passkey)');
  if (pathname.endsWith('/list-user-passkeys')) {
    const list: unknown = await response.json().catch(() => null);
    if (!Array.isArray(list)) return Response.json(list, { status: response.status });
    const where = db.prepare('SELECT origin FROM passkey_origin WHERE passkeyId=?');
    return Response.json(
      list.map((item: { id?: unknown } | null) => ({
        ...item,
        origin: (where.get(String(item?.id)) as { origin: string } | undefined)?.origin ?? null,
      })),
      { status: response.status },
    );
  }
  return response;
}
