import { DatabaseSync } from 'node:sqlite';
import { chmodSync } from 'node:fs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { passkey } from '@better-auth/passkey';
import { PersonalTokens, TOKEN_FRESH_MS, bearerSecret } from './personal-tokens.ts';
import { appHandoff } from './app-handoff.ts';
import { listSessions, readOnlySession, revokeSession, sessionLive } from './sessions.ts';
import { createOwnerStore, normalizeEmail } from './owner.ts';
import { recordPasskeyOrigins } from './passkey-origins.ts';
import type { PresentedToken, TokenInput, TokenRefusal, TokenRow } from './personal-tokens.ts';

export type SetupMode = 'local' | 'tailscale' | 'token' | 'disabled';
export type AccessOptions = {
  path: string;
  origin: string;
  extraOrigins?: string[];
  secret: string | undefined;
  ownerLogin: string;
  localSetup?: boolean;
  setupMode?: SetupMode;
  setupToken?: string;
};
export type AccountKey = string;
export type SessionContext = string;
export type Identity =
  | { accountId: string; context: SessionContext; owner: boolean; sessionStartedAt: number }
  | { accountId: string; context: SessionContext; owner: boolean; token: PresentedToken };
export type Person = { key: AccountKey; name: string; email: string };
export type AccessInput = {
  invite?: unknown;
  name?: unknown;
  email?: unknown;
  password?: unknown;
  response?: { id?: unknown } | null;
};
export type AccessRequest = {
  pathname: string;
  search?: string;
  method: string;
  headers: HeadersInit;
  address?: string;
  input?: AccessInput;
};
export type Access = Awaited<ReturnType<typeof createAccess>>;

type UserRow = { id: string; name: string; email: string };
type PresentedBearer = { row?: TokenRow; token?: PresentedToken; refusal?: TokenRefusal };
type SessionDeleted = (ended: { id: string }) => Promise<void>;

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const loopback = (address: string | undefined) =>
  (['127.0.0.1', '::1', '::ffff:127.0.0.1'] as (string | undefined)[]).includes(address);
const json = (value: unknown, status = 200) => Response.json(value, { status });

export async function createAccess({
  path,
  origin,
  extraOrigins = [],
  secret,
  ownerLogin,
  localSetup = false,
  setupMode = localSetup ? 'local' : 'tailscale',
  setupToken,
}: AccessOptions) {
  if (!secret || secret.length < 32)
    throw new Error('A persistent Better Auth secret of at least 32 characters is required.');
  if (!['local', 'tailscale', 'token', 'disabled'].includes(setupMode))
    throw new Error('Unsupported first-account setup mode.');
  const configuredOwner = ownerLogin ? normalizeEmail(ownerLogin) : null;
  if (ownerLogin && !configuredOwner)
    throw new Error('Configure BOTROOM_OWNER_LOGIN with the workspace owner’s email.');
  if (!configuredOwner && setupMode !== 'local')
    throw new Error('Configure BOTROOM_OWNER_LOGIN with the workspace owner’s email.');
  if (
    setupMode === 'local' &&
    !['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)
  )
    throw new Error('Local setup requires a loopback origin.');
  if (
    setupMode === 'token' &&
    (typeof setupToken !== 'string' || setupToken.length < 32 || setupToken.length > 256)
  )
    throw new Error(
      'Configure a private bootstrap token of 32–256 characters, or disable first-account setup.',
    );
  const db = new DatabaseSync(path);
  if (path !== ':memory:') chmodSync(path, 0o600);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  const origins = [origin];
  for (const extra of extraOrigins) {
    if (new URL(extra).origin !== extra) throw new Error('Extra origins must be exact origins.');
    if (!origins.includes(extra)) origins.push(extra);
  }
  const sessionEnded = new Set<(context: SessionContext) => void>();
  const buildAuth = (base: string) =>
    betterAuth({
      appName: 'Botroom',
      baseURL: base,
      trustedOrigins: origins,
      secret,
      database: db,
      emailAndPassword: {
        enabled: true,
        minPasswordLength: 12,
        maxPasswordLength: 128,
        revokeSessionsOnPasswordReset: true,
      },
      plugins: [
        passkey({
          rpID: new URL(base).hostname,
          rpName: 'Botroom',
          origin: base,
          authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
          registration: {
            afterVerification: ({ verification }) => {
              if (!verification.registrationInfo?.userVerified)
                throw new APIError('BAD_REQUEST', {
                  message: 'Verify your identity on your device to add this passkey.',
                });
            },
          },
          authentication: {
            afterVerification: ({ verification }) => {
              if (!verification.authenticationInfo?.userVerified)
                throw new APIError('UNAUTHORIZED', {
                  message: 'Verify your identity on your device to sign in.',
                });
            },
          },
        }),
        appHandoff(db),
      ],
      session: { expiresIn: 30 * 86400, updateAge: 86400, cookieCache: { enabled: false } },
      databaseHooks: {
        session: {
          delete: {
            after: ((ended: { id: string }) => {
              for (const listener of sessionEnded) listener(hash(ended.id));
            }) as SessionDeleted,
          },
        },
      },
      advanced: {
        useSecureCookies: base.startsWith('https:'),
        cookiePrefix: 'botroom',
        defaultCookieAttributes: { httpOnly: true, sameSite: 'strict' },
        ipAddress: { ipAddressHeaders: ['x-botroom-client'] },
      },
      rateLimit: {
        enabled: true,
        storage: 'database',
        window: 60,
        max: 100,
        customRules: {
          '/sign-in/email': { window: 60, max: 5 },
          '/sign-up/email': { window: 60, max: 5 },
          '/app-handoff': { window: 60, max: 5 },
          '/app-exchange': { window: 60, max: 5 },
        },
      },
      telemetry: { enabled: false },
      logger: { disabled: true },
    });
  type OriginConfig = { origin: string; host: string; auth: ReturnType<typeof buildAuth> };
  const configs: OriginConfig[] = origins.map((base) => ({
    origin: base,
    host: new URL(base).host,
    auth: buildAuth(base),
  }));
  const byHost = new Map(configs.map((config) => [config.host, config]));
  const configFor = (headers: Headers) =>
    configs.length === 1
      ? configs[0]
      : (byHost.get(String(headers.get('host') ?? '').toLowerCase()) ?? null);
  try {
    await (await configs[0]!.auth.$context).runMigrations();
    db.exec(
      'CREATE TABLE IF NOT EXISTS passkey_origin (passkeyId TEXT PRIMARY KEY, origin TEXT NOT NULL)',
    );
    db.exec(
      'CREATE TABLE IF NOT EXISTS household_invite (id INTEGER PRIMARY KEY CHECK(id=1), email TEXT NOT NULL, digest TEXT NOT NULL, expires INTEGER NOT NULL)',
    );
  } catch (error) {
    db.close();
    throw error;
  }
  const owner = createOwnerStore(db, configuredOwner ?? '');
  const tokens = new PersonalTokens(db);
  const accountKeyOf = (row: Pick<UserRow, 'id' | 'email'>): AccountKey =>
    owner.isOwner(row.email) ? 'owner' : `account:${row.id}`;
  let canSeeBot: (accountKey: AccountKey, botId: string) => boolean = () => false;
  let pending: Promise<unknown> = Promise.resolve();
  const count = () => (db.prepare('SELECT COUNT(*) AS n FROM user').get() as { n: number }).n;
  const session = async (headers: HeadersInit, readOnly = false) => {
    const h = new Headers(headers);
    const config = configFor(h);
    if (!config) return null;
    if (readOnly) {
      const ctx = await config.auth.$context;
      return readOnlySession(db, h, ctx.secret, ctx.authCookies.sessionToken.name);
    }
    return config.auth.api.getSession({ headers: h });
  };
  function canSetUp(headers: Headers, address: string | undefined) {
    if (!loopback(address)) return false;
    if (setupMode === 'local') return true;
    if (setupMode === 'tailscale') return owner.isOwner(headers.get('tailscale-user-login'));
    if (setupMode !== 'token') return false;
    const candidate = headers.get('x-botroom-setup-token');
    return (
      typeof candidate === 'string' &&
      candidate.length <= 256 &&
      timingSafeEqual(Buffer.from(hash(candidate)), Buffer.from(hash(setupToken as string)))
    );
  }
  function invitation(token: unknown) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
    return db
      .prepare('SELECT email FROM household_invite WHERE id=1 AND digest=? AND expires>?')
      .get(hash(token), Date.now()) as { email: string } | undefined;
  }
  function forward(
    config: OriginConfig,
    pathname: string,
    headers: Headers,
    input: unknown,
    address: string | undefined,
    method = 'POST',
    search = '',
  ) {
    const clean = new Headers(headers);
    clean.delete('content-length');
    clean.delete('transfer-encoding');
    clean.delete('x-botroom-setup-token');
    clean.set('content-type', 'application/json');
    clean.set('x-botroom-client', address || 'unknown');
    return config.auth.handler(
      new Request(config.origin + '/api/auth' + pathname + search, {
        method,
        headers: clean,
        ...(method === 'POST' ? { body: JSON.stringify(input) } : {}),
      }),
    );
  }
  async function register(
    config: OriginConfig,
    headers: Headers,
    input: AccessInput,
    address: string | undefined,
  ) {
    const firstSetup = count() === 0 && canSetUp(headers, address);
    let email: string | undefined;
    if (firstSetup) {
      const configured = owner.current();
      if (configured) {
        email = configured;
      } else {
        const supplied = normalizeEmail(input.email);
        if (!supplied) return json({ error: 'Enter your email address.' }, 400);
        email = supplied;
      }
    } else {
      email = invitation(input.invite)?.email;
    }
    if (!email || count() >= 2) return json({ error: 'Account creation is invitation-only.' }, 403);
    const response = await forward(
      config,
      '/sign-up/email',
      headers,
      { name: input.name, email, password: input.password },
      address,
    );
    if (response.ok) {
      if (firstSetup && !owner.current()) owner.claim(email);
      else if (!owner.isOwner(email)) db.prepare('DELETE FROM household_invite WHERE id=1').run();
    }
    return response;
  }
  function presented(headers: Headers, readOnly = false): PresentedBearer | null | undefined {
    const secret = bearerSecret(headers);
    if (secret === undefined) return undefined;
    return secret ? tokens.authenticate(secret, !readOnly) : null;
  }
  return {
    async identity(
      headers: HeadersInit,
      { readOnly = false }: { readOnly?: boolean } = {},
    ): Promise<Identity | null> {
      const found = presented(new Headers(headers), readOnly);
      if (found !== undefined) {
        const user = found?.row
          ? (db.prepare('SELECT id, email FROM user WHERE id=?').get(found.row.account) as
              | Pick<UserRow, 'id' | 'email'>
              | undefined)
          : null;
        return user
          ? {
              accountId: user.id,
              context: `token:${found!.row!.id}`,
              owner: owner.isOwner(user.email),
              token: found!.token!,
            }
          : null;
      }
      const current = await session(headers, readOnly);
      if (!current) return null;
      const context = hash(current.session.id);
      return {
        accountId: current.user.id,
        context,
        owner: owner.isOwner(current.user.email),
        sessionStartedAt: new Date(current.session.createdAt).getTime(),
      };
    },
    listTokens: (accountId: string) => tokens.list(accountId),
    createToken: (accountId: string, input: TokenInput, accountKey: AccountKey) =>
      tokens.create(accountId, input, (botId) => canSeeBot(accountKey, botId)),
    revokeToken: (accountId: string, id: unknown) => tokens.revoke(accountId, id),
    listSessions: (accountId: string) => listSessions(db, accountId),
    revokeSession: (accountId: string, context: string) =>
      revokeSession(db, configs[0]!.auth, accountId, context),
    async authorized(headers: HeadersInit) {
      return Boolean(await session(headers));
    },
    bearerRefusal(headers: HeadersInit) {
      return presented(new Headers(headers), true)?.refusal ?? null;
    },
    onTokenRevoked: (listener: (tokenId: string) => void) => tokens.onRevoke(listener),
    sessionActive(context: SessionContext, account: AccountKey) {
      return (
        db
          .prepare(
            'SELECT session.id,session.expiresAt,user.email,user.id AS userId FROM session JOIN user ON user.id=session.userId',
          )
          .all() as { id: string; expiresAt: number | string; email: string; userId: string }[]
      ).some(
        (row) =>
          hash(row.id) === context &&
          sessionLive(row.expiresAt) &&
          accountKeyOf({ id: row.userId, email: row.email }) === account,
      );
    },
    accountIdFor(key: AccountKey) {
      return (
        (db.prepare('SELECT id,email FROM user').all() as Pick<UserRow, 'id' | 'email'>[]).find(
          (row) => accountKeyOf(row) === key,
        )?.id ?? null
      );
    },
    onSessionEnded(listener: (context: SessionContext) => void) {
      sessionEnded.add(listener);
      return () => sessionEnded.delete(listener);
    },
    setBotVisibility(fn: (accountKey: AccountKey, botId: string) => boolean) {
      canSeeBot = fn;
    },
    recordTokenOperation: (tokenId: string, operationId: string) =>
      tokens.recordOperation(tokenId, operationId),
    tokenMadeOperation: (tokenId: string, operationId: string) =>
      tokens.madeOperation(tokenId, operationId),
    origins: [...origins],
    people(): Person[] {
      return (
        db.prepare('SELECT id, name, email FROM user ORDER BY createdAt').all() as UserRow[]
      ).map((row) => ({
        key: owner.isOwner(row.email) ? 'owner' : `account:${row.id}`,
        name: row.name,
        email: row.email,
      }));
    },
    async handle({
      pathname,
      search = '',
      method,
      headers: rawHeaders,
      address,
      input = {},
    }: AccessRequest): Promise<Response> {
      const headers = new Headers(rawHeaders);
      if (headers.has('authorization'))
        return json({ error: 'This token cannot call this route.' }, 403);
      const config = configFor(headers);
      if (!config) return json({ error: 'Unexpected Host header.' }, 403);
      if (configs.length > 1 && headers.has('origin') && headers.get('origin') !== config.origin)
        return json({ error: 'Cross-origin request rejected.' }, 403);
      if (pathname === '/api/access' && method === 'GET') {
        const current = await session(headers);
        const setupRequired = count() === 0;
        const setup = setupRequired && canSetUp(headers, address);
        return json({
          user: current
            ? { id: current.user.id, name: current.user.name, email: current.user.email }
            : null,
          setupRequired,
          setup,
          setupMode,
          setupEmail: setup ? owner.current() || null : null,
          canInvite: owner.isOwner(current?.user.email) && count() < 2,
          recentSignIn: current
            ? Date.now() - new Date(current.session.createdAt).getTime() < TOKEN_FRESH_MS
            : false,
        });
      }
      if (pathname === '/api/access/register' && method === 'POST') {
        const result = pending.then(() => register(config, headers, input, address));
        pending = result.catch(() => {});
        return result;
      }
      if (pathname === '/api/access/invitation' && method === 'POST') {
        const invite = invitation(input.invite);
        return invite && count() < 2
          ? json({ email: invite.email })
          : json({ error: 'This invitation has expired or has already been used.' }, 403);
      }
      if (pathname === '/api/access/invite' && method === 'POST') {
        const current = await session(headers);
        if (!owner.isOwner(current?.user.email))
          return json({ error: 'Only the workspace owner can invite someone.' }, 403);
        if (count() >= 2)
          return json({ error: 'This workspace already has its two accounts.' }, 409);
        const email = normalizeEmail(input.email);
        if (!email || owner.isOwner(email))
          return json({ error: 'Enter the other person’s email address.' }, 400);
        const token = randomBytes(32).toString('hex');
        db.prepare('INSERT OR REPLACE INTO household_invite VALUES (1,?,?,?)').run(
          email,
          hash(token),
          Date.now() + 86400_000,
        );
        return json({ url: config.origin + '/#invite=' + token, expiresInHours: 24 });
      }
      if (
        method === 'POST' &&
        [
          '/api/auth/sign-in/email',
          '/api/auth/sign-out',
          '/api/auth/change-password',
          '/api/auth/app-handoff',
          '/api/auth/app-exchange',
        ].includes(pathname)
      ) {
        return forward(config, pathname.slice('/api/auth'.length), headers, input, address);
      }
      const passkeyRoutes: Record<string, string> = {
        '/api/auth/passkey/generate-register-options': 'GET',
        '/api/auth/passkey/generate-authenticate-options': 'GET',
        '/api/auth/passkey/verify-registration': 'POST',
        '/api/auth/passkey/verify-authentication': 'POST',
        '/api/auth/passkey/list-user-passkeys': 'GET',
        '/api/auth/passkey/delete-passkey': 'POST',
      };
      if (passkeyRoutes[pathname] === method) {
        const path = pathname.slice('/api/auth'.length);
        const response = await forward(config, path, headers, input, address, method, search);
        if (pathname.endsWith('/generate-authenticate-options') && response.ok) {
          return Response.json(
            { ...(await response.json()), userVerification: 'required' },
            { status: response.status, headers: response.headers },
          );
        }
        return response.ok
          ? recordPasskeyOrigins(db, pathname, input, response, config.origin)
          : response;
      }
      return json({ error: 'Not found.' }, 404);
    },
    async close() {
      await pending;
      db.close();
    },
  };
}
