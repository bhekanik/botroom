import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint, sessionMiddleware } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { z } from 'zod';
import { sessionLive, sessionTime } from './sessions.ts';

export const APP_CODE_MS = 60_000;
export const APP_SIGN_IN_FRESH_MS = 2 * 60_000;
export const APP_CODE_EXPIRED = 'This sign-in link has expired. Try again from the app.';
export const APP_SIGN_IN_STALE =
  'This sign-in took too long. Close this and try again from the app.';

type Handoff = { userId: string; challenge: string; sessionId: string; expires: number };
type Sheet = { token: string; createdAt: number | string; expiresAt: number | string };

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const sameText = (left: string, right: string) =>
  left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));
const expired = () => new APIError('BAD_REQUEST', { message: APP_CODE_EXPIRED });
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

export function appHandoff(db: DatabaseSync): BetterAuthPlugin {
  db.exec(
    'CREATE TABLE IF NOT EXISTS app_handoff (digest TEXT PRIMARY KEY, userId TEXT NOT NULL, challenge TEXT NOT NULL, sessionId TEXT NOT NULL, expires INTEGER NOT NULL)',
  );
  return {
    id: 'botroom-app-handoff',
    endpoints: {
      appHandoff: createAuthEndpoint(
        '/app-handoff',
        {
          method: 'POST',
          use: [sessionMiddleware],
          body: z.strictObject({
            challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
            state: z.string().min(1).max(256),
          }),
        },
        async (ctx) => {
          const now = Date.now();
          if (
            now - new Date(ctx.context.session.session.createdAt).getTime() >=
            APP_SIGN_IN_FRESH_MS
          )
            throw new APIError('FORBIDDEN', { message: APP_SIGN_IN_STALE });
          db.prepare('DELETE FROM app_handoff WHERE expires<=?').run(now);
          const code = randomBytes(32).toString('base64url');
          db.prepare('INSERT INTO app_handoff VALUES (?,?,?,?,?)').run(
            digest(code),
            ctx.context.session.user.id,
            ctx.body.challenge,
            ctx.context.session.session.id,
            now + APP_CODE_MS,
          );
          return ctx.json({ code });
        },
      ),
      appExchange: createAuthEndpoint(
        '/app-exchange',
        {
          method: 'POST',
          body: z.strictObject({
            code: z.string().min(1).max(256),
            verifier: z.string().min(1).max(256),
          }),
        },
        async (ctx) => {
          const row = db
            .prepare(
              'DELETE FROM app_handoff WHERE digest=? RETURNING userId, challenge, sessionId, expires',
            )
            .get(digest(ctx.body.code)) as Handoff | undefined;
          if (!row || row.expires <= Date.now()) throw expired();
          if (!VERIFIER.test(ctx.body.verifier)) throw expired();
          const challenge = createHash('sha256').update(ctx.body.verifier).digest('base64url');
          if (!sameText(challenge, row.challenge)) throw expired();
          const sheet = db
            .prepare('SELECT token, createdAt, expiresAt FROM session WHERE id=? AND userId=?')
            .get(row.sessionId, row.userId) as Sheet | undefined;
          if (!sheet || !sessionLive(sheet.expiresAt)) throw expired();
          const user = await ctx.context.internalAdapter.findUserById(row.userId);
          if (!user) throw expired();
          const session = await ctx.context.internalAdapter.createSession(
            user.id,
            false,
            { createdAt: new Date(sessionTime(sheet.createdAt)) },
            true,
          );
          if (!session)
            throw new APIError('INTERNAL_SERVER_ERROR', {
              message: 'Botroom couldn’t start the sign-in. Try again from the app.',
            });
          await ctx.context.internalAdapter.deleteSession(sheet.token);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ user: { id: user.id, name: user.name, email: user.email } });
        },
      ),
    },
  };
}
