import type { IncomingMessage, ServerResponse } from 'node:http';
import { guardRequest } from '../application/index.ts';
import { routeScopes, accountKey } from '../access/index.ts';
import type { Principal, TokenGrant } from '../access/index.ts';
import type { createHttpApp } from './app.ts';
import { createInstallRoutes } from './install-routes.ts';
import { createCallRingReceiptHandler, type RingReceiptCalls } from './call-ring-receipt.ts';
import {
  createOutboundPhoneWebhookHandler,
  type OutboundPhoneWebhookTarget,
} from './outbound-phone-webhook.ts';
import {
  createWebhookIntakeHandler,
  type AppleHealthWebhookIntake,
  type WebhookIntakeRunner,
} from './webhook-intake.ts';
import { gzipped, isAcceptableEncoding, rejectEncoding, send } from './json-reply.ts';
import { nodeRequestListener } from './node-listener.ts';
import { authorized, body } from './request-input.ts';
import { isSpaRoute, serveWeb } from './spa.ts';
import type { WebDist } from './spa.ts';

type Thrown = { status?: unknown; apiCode?: unknown } | null | undefined;
type RequestIdentity = {
  accountId: string;
  context: string;
  owner?: boolean;
  token?: TokenGrant;
  sessionStartedAt?: number;
};
type AccessInput = {
  invite?: unknown;
  name?: unknown;
  email?: unknown;
  password?: unknown;
  response?: { id?: unknown } | null;
};
type ListenerAccess = {
  identity(headers: HeadersInit, options?: { readOnly?: boolean }): Promise<RequestIdentity | null>;
  handle(request: {
    pathname: string;
    search?: string;
    method: string;
    headers: Headers;
    address?: string;
    input?: AccessInput;
  }): Promise<Response>;
  bearerRefusal(headers: HeadersInit): { code: string; message: string } | null;
};
type PathPageRequest = {
  id: string;
  path: string;
  query: URLSearchParams;
  mode: 'path';
  account: string | null;
};
type ListenerPagesHost = {
  owns(host: string | undefined): { id: string | null } | null;
  handle(req: IncomingMessage, res: ServerResponse, owned: { id: string | null }): Promise<unknown>;
  serve(req: IncomingMessage, res: ServerResponse, request: PathPageRequest): Promise<unknown>;
};
type EnrollInput = { code: string; name: string };
export type ListenerRuntime = Parameters<typeof guardRequest>[0] & {
  execution: {
    enroll(input: EnrollInput): unknown;
    enrollmentStep(code: unknown, step: unknown): unknown;
  };
  connections?: { inspect(): { workerOrigin: string } } | null;
  calls?: RingReceiptCalls | null;
  outboundPhone?: OutboundPhoneWebhookTarget | null;
  webhookRunner?: WebhookIntakeRunner | null;
  appleHealth?: AppleHealthWebhookIntake | null;
  pagesConfig: { host: string };
  pages?: unknown;
  appConnections?: { readEmailInlineImage?(token: string): Buffer | null } | null;
  live?: { touch(): void } | null;
};
type OpenPage<Runtime> = (request: {
  res: ServerResponse;
  url: URL;
  account: string;
  runtime: Runtime;
  redirect: (response: ServerResponse, location: string) => void;
}) => void;
export type RequestListenerOptions<Runtime extends ListenerRuntime> = {
  runtime: Runtime;
  token: string;
  access: ListenerAccess | undefined;
  publicOrigin: string;
  allowedOrigins: Set<string>;
  web: WebDist | null;
  serveWebEnabled?: boolean;
  pagesHost: ListenerPagesHost | null;
  openPage: OpenPage<Runtime>;
  httpApp: ReturnType<typeof createHttpApp> | null;
  privacy: Parameters<typeof guardRequest>[1] | null;
  principalChecks: WeakMap<Principal, () => Promise<boolean>>;
  requestPrincipals: WeakMap<object, Principal>;
  scopeKnowledge: () => void;
  trackOpen: (context: string, res: ServerResponse) => void;
  logRefusedWorker: (address: string, reason: string) => void;
};

const NON_JSON_V1_GET = [
  /^\/api\/v1\/events$/,
  /^\/api\/v1\/bots\/[^/]+\/export$/,
  /^\/api\/v1\/bots\/[^/]+\/computer\/still$/,
  /^\/api\/v1\/chats\/[^/]+\/bot-computer\/view(?:\/.*)?$/,
  /^\/api\/v1\/resources\/[^/]+\/content$/,
  /^\/api\/v1\/media\/(image|favicon)$/,
  /^\/api\/v1\/chats\/[^/]+\/html-card$/,
];
const expectsJsonResponse = (
  method: string | undefined,
  pathname: string,
  headers: IncomingMessage['headers'],
) => {
  if (pathname.startsWith('/api/v1/')) {
    if (method === 'POST' && pathname === '/api/v1/voice/speak') return false;
    if (method === 'GET' && pathname === '/api/v1/workspace' && headers['botroom-prefetch'] === '1')
      return false;
    return !(method === 'GET' && NON_JSON_V1_GET.some((pattern) => pattern.test(pathname)));
  }
  return (
    pathname.startsWith('/api/') &&
    pathname !== '/api/pages/open' &&
    pathname !== '/api/worker/connect'
  );
};

export function createRequestListener<Runtime extends ListenerRuntime>({
  runtime,
  token,
  access,
  publicOrigin,
  allowedOrigins,
  web,
  serveWebEnabled = web !== null,
  pagesHost,
  openPage,
  httpApp,
  privacy,
  principalChecks,
  requestPrincipals,
  scopeKnowledge,
  trackOpen,
  logRefusedWorker,
}: RequestListenerOptions<Runtime>) {
  const installRoutes = createInstallRoutes({
    execution: runtime.execution,
    origin: () => runtime.connections?.inspect().workerOrigin ?? publicOrigin,
    cliOrigin: publicOrigin,
  });
  const callRingReceipt = createCallRingReceiptHandler({
    calls: runtime.calls ?? null,
  });
  const outboundPhoneWebhook = createOutboundPhoneWebhookHandler({
    outboundPhone: runtime.outboundPhone ?? null,
  });
  const webhookIntake = createWebhookIntakeHandler({
    webhookRunner: runtime.webhookRunner ?? null,
    appleHealth: runtime.appleHealth ?? null,
  });
  const enrollAttempts = new Map<string | undefined, { until: number; count: number }>();
  const v1Listener = nodeRequestListener(async (request, { incoming }) => {
    const principal = requestPrincipals.get(incoming);
    return gzipped(
      await httpApp!.fetch(request, {
        principal,
        revalidate: principal ? principalChecks.get(principal) : undefined,
      }),
      incoming.headers['accept-encoding'],
    );
  });
  const tokenRefused = (res: ServerResponse, refusal: { code: string; message: string }) =>
    send(res, 401, {
      error: {
        code: refusal.code,
        message: refusal.message,
        retryable: false,
        outcome: 'not_accepted',
      },
    });
  return async (req: IncomingMessage, res: ServerResponse) => {
    const onPageHost = pagesHost?.owns(req.headers.host) ?? null;
    if (onPageHost) {
      try {
        return await pagesHost!.handle(req, res, onPageHost);
      } catch {
        if (!res.headersSent) {
          res.writeHead(500, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
        }
        return res.end('Something went wrong.');
      }
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; media-src blob:; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
    try {
      const url = new URL(req.url!, `http://${req.headers.host}`);
      if (await callRingReceipt(req, res, url.pathname)) return;
      if (await outboundPhoneWebhook(req, res, url.pathname)) return;
      if (await webhookIntake(req, res, url.pathname)) return;
      if (req.method === 'GET' || req.method === 'HEAD') {
        const mediaMatch = /^\/m\/([a-f0-9]{64})\.png$/.exec(url.pathname);
        if (mediaMatch) {
          const png = runtime.appConnections?.readEmailInlineImage?.(mediaMatch[1]!) ?? null;
          if (!png) {
            res.writeHead(404, {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
            });
            return res.end('Not found.');
          }
          res.writeHead(200, {
            'Content-Type': 'image/png',
            'Content-Length': png.length,
            'Cache-Control': 'public, max-age=2592000, immutable',
            'Cross-Origin-Resource-Policy': 'cross-origin',
            'X-Content-Type-Options': 'nosniff',
          });
          return res.end(req.method === 'HEAD' ? undefined : png);
        }
      }
      if (!token && !access && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
        return send(res, 403, { error: 'Unexpected Host header.' });
      if (
        req.headers.origin &&
        (publicOrigin
          ? !allowedOrigins.has(req.headers.origin) ||
            (allowedOrigins.size > 1 &&
              new URL(req.headers.origin).host !== String(req.headers.host).toLowerCase())
          : ![`http://${req.headers.host}`, `https://${req.headers.host}`].includes(
              req.headers.origin,
            ))
      ) {
        return send(res, 403, { error: 'Cross-origin request rejected.' });
      }
      if (req.headers['sec-fetch-site'] === 'cross-site') {
        const topLevelDocument =
          (req.method === 'GET' || req.method === 'HEAD') &&
          req.headers['sec-fetch-mode'] === 'navigate' &&
          (req.headers['sec-fetch-dest'] === 'document' ||
            req.headers['sec-fetch-dest'] === 'empty');
        if (
          topLevelDocument &&
          serveWebEnabled &&
          isSpaRoute(url.pathname) &&
          serveWeb(
            web,
            req.method,
            url.pathname,
            res,
            req.headers.accept,
            req.headers['accept-encoding'],
          )
        ) {
          return;
        }
        return send(res, 403, { error: 'Cross-site request rejected.' });
      }
      if (await installRoutes(req, res, url.pathname)) return;
      if (
        serveWebEnabled &&
        serveWeb(
          web,
          req.method,
          url.pathname,
          res,
          req.headers.accept,
          req.headers['accept-encoding'],
        )
      )
        return;
      if (!serveWebEnabled && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/p/'))
        return send(res, 404, { error: 'Web client is disabled.' });
      if (
        access &&
        (url.pathname === '/api/access' ||
          url.pathname.startsWith('/api/access/') ||
          url.pathname.startsWith('/api/auth/'))
      ) {
        if (!['GET', 'POST'].includes(req.method!))
          return send(res, 405, { error: 'Method not allowed.' });
        if (req.method === 'POST' && !req.headers['content-type']?.startsWith('application/json'))
          return send(res, 415, { error: 'Expected application/json.' });
        if (
          req.method === 'POST' &&
          req.headers.cookie &&
          (await access.identity(req.headers as HeadersInit))?.token
        ) {
          return send(res, 403, { error: 'This token cannot call this route.' });
        }
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers))
          if (typeof value === 'string') headers.set(name, value);
        const response = await access.handle({
          pathname: url.pathname,
          search: url.search,
          method: req.method!,
          headers,
          address: req.socket.remoteAddress,
          input: req.method === 'POST' ? ((await body(req)) as AccessInput) : undefined,
        });
        res.setHeader('Cache-Control', 'no-store');
        for (const [name, value] of response.headers)
          if (name !== 'set-cookie') res.setHeader(name, value);
        const cookies = response.headers.getSetCookie();
        if (cookies.length) res.setHeader('Set-Cookie', cookies);
        res.writeHead(response.status);
        return res.end(await response.text());
      }
      if (req.method === 'POST' && url.pathname === '/api/worker/enroll') {
        if (!isAcceptableEncoding(req.headers['accept-encoding'])) return rejectEncoding(res);
        if (!req.headers['content-type']?.startsWith('application/json'))
          return send(res, 415, { error: 'Expected application/json.' });
        const ip = req.socket.remoteAddress;
        const now = Date.now();
        for (const [key, value] of enrollAttempts)
          if (value.until < now) enrollAttempts.delete(key);
        const attempts = enrollAttempts.get(ip) || { until: now + 60_000, count: 0 };
        if (++attempts.count > 10 || enrollAttempts.size > 1000)
          return send(res, 429, { error: 'Too many enrollment attempts.' });
        enrollAttempts.set(ip, attempts);
        return send(
          res,
          201,
          runtime.execution.enroll(
            (await body(req)) as Parameters<Runtime['execution']['enroll']>[0],
          ),
        );
      }
      const readOnlyAuth = !isAcceptableEncoding(req.headers['accept-encoding']);
      if (readOnlyAuth && expectsJsonResponse(req.method, url.pathname, req.headers))
        return rejectEncoding(res);
      const identity: RequestIdentity | null = access
        ? await access.identity(
            req.headers as HeadersInit,
            readOnlyAuth ? { readOnly: true } : undefined,
          )
        : authorized(req, token)
          ? { accountId: 'legacy-fixture', context: 'legacy-fixture' }
          : null;
      if (identity?.token && !url.pathname.startsWith('/api/v1/'))
        return send(res, 403, { error: 'This token cannot call this route.' });
      const pageRoute =
        pagesHost && !runtime.pagesConfig.host
          ? /^\/p\/([a-f0-9]{32})(\/.*)?$/.exec(url.pathname)
          : null;
      if (pageRoute) {
        for (const name of ['X-Frame-Options', 'Content-Security-Policy', 'Permissions-Policy'])
          res.removeHeader(name);
        return await pagesHost!.serve(req, res, {
          id: pageRoute[1]!,
          path: pageRoute[2] ?? '/',
          query: url.searchParams,
          mode: 'path',
          account: identity ? accountKey(access ? identity : null) : null,
        });
      }
      if (!identity && req.method === 'GET' && url.pathname === '/api/pages/open') {
        res.writeHead(302, {
          Location: `/sign-in?next=${encodeURIComponent(url.pathname + url.search)}`,
          'Cache-Control': 'no-store',
        });
        return res.end();
      }
      if (!identity) {
        const refusal = access?.bearerRefusal?.(req.headers as HeadersInit);
        if (refusal) return tokenRefused(res, refusal);
        if (httpApp && url.pathname.startsWith('/api/v1/')) return v1Listener(req, res);
        if (url.pathname === '/api/worker/connect')
          logRefusedWorker(
            String(req.socket.remoteAddress || 'unknown'),
            'not a WebSocket upgrade',
          );
        return send(res, 401, { error: 'Sign in to Botroom to continue.' });
      }
      const account = accountKey(access ? identity : null);
      const principal = Object.freeze({
        account,
        accountId: identity.accountId,
        context: identity.context,
        ...(identity.token ? { token: identity.token } : {}),
        ...(identity.sessionStartedAt === undefined
          ? {}
          : { sessionStartedAt: identity.sessionStartedAt }),
      });
      const revalidate = access
        ? async () => {
            const current = await access.identity(
              req.headers as HeadersInit,
              readOnlyAuth ? { readOnly: true } : undefined,
            );
            return (
              current?.context === identity.context &&
              current?.accountId === identity.accountId &&
              accountKey(current) === account
            );
          }
        : async () => authorized(req, token);
      principalChecks.set(principal, revalidate);
      scopeKnowledge();
      if (url.pathname.startsWith('/api/v1/')) {
        if (!httpApp) return send(res, 503, { error: 'Application contract is unavailable.' });
        requestPrincipals.set(req, principal);
        if (identity.token) {
          const scopes = routeScopes(req.method!, url.pathname);
          if (!scopes || !scopes.some((scope) => identity.token!.scopes.includes(scope))) {
            return send(res, 403, {
              error: {
                code: 'operation_denied',
                message: 'This token cannot do this.',
                retryable: false,
                outcome: 'not_accepted',
              },
            });
          }
        }
        if (identity.token || (req.method === 'GET' && url.pathname === '/api/v1/events')) {
          trackOpen(identity.context, res);
          if (!(await revalidate()))
            return identity.token
              ? tokenRefused(
                  res,
                  access!.bearerRefusal(req.headers as HeadersInit) ?? {
                    code: 'auth_required',
                    message: 'Sign in to Botroom to continue.',
                  },
                )
              : send(res, 401, { error: 'Sign in to Botroom to continue.' });
        }
        if (req.method === 'POST') res.once('finish', () => runtime.live?.touch());
        return v1Listener(req, res);
      }
      if (req.method === 'GET' && url.pathname === '/api/pages/open' && runtime.pages) {
        return openPage({
          res,
          url,
          account,
          runtime,
          redirect: (response, location) => {
            response.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
            response.end();
          },
        });
      }
      if (privacy)
        guardRequest(runtime, privacy, {
          method: 'GET',
          pathname: url.pathname,
          params: url.searchParams,
          account,
        });
      send(res, 404, { error: 'Not found.' });
    } catch (error) {
      send(
        res,
        Number.isSafeInteger((error as Thrown)?.status)
          ? (error as { status: number }).status
          : 400,
        {
          error: (error as { message?: string }).message,
          ...(typeof (error as Thrown)?.apiCode === 'string'
            ? { code: (error as { apiCode: string }).apiCode }
            : {}),
        },
      );
    }
  };
}
