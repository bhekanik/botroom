import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { WORKER_CLOSE_TIMEOUT_MS, watchWorkerLiveness } from '../execution/index.ts';
import type { WorkerPingOptions } from '../execution/index.ts';
import { createHttpApp, webServingEnabled, appleMinimumBuild } from '../http/index.ts';
import type { Access, Principal } from '../access/index.ts';
import { createRequestListener, loadWebDist, OutboundPhoneListenRelay } from '../http/index.ts';
import { RealtimeVoiceRelay } from '../voice/index.ts';
import type { CreateRealtimeDriver } from '../voice/index.ts';
import type { WebDist } from '../http/index.ts';
import { resolveFace } from '../bots/index.ts';
import { Privacy, accountKey, ApplicationFailure } from '../access/index.ts';
import { createPagesHost, openPage } from '../pages/index.ts';
import { ViewRelay, VIEW_CLOSE } from '../computers/index.ts';
import type { ViewDecision } from '../computers/index.ts';
import { createChatRowReader } from '../application/index.ts';
import { composeApplication } from './applications.ts';
import type { HttpRuntime } from './http-runtime.ts';

type PagesShell = NonNullable<Parameters<typeof createPagesHost>[0]['shell']>;
export type HttpServerOptions = {
  token?: string;
  publicOrigin?: string;
  extraOrigins?: string[];
  access?: Access;
  sse?: { pingMs?: number; backlogBytes?: number };
  serveWeb?: boolean;
  workerPing?: WorkerPingOptions;
  minimumAppleBuild?: number;
  pagesShell?: PagesShell;
  log?: (message: string) => void;
  realtimeDriver?: CreateRealtimeDriver;
};

const webDist = fileURLToPath(new URL('../../web/dist/', import.meta.url));
let webCache: WebDist | null = null;

export function createHttpServer(
  runtime: HttpRuntime,
  {
    token = '',
    publicOrigin = '',
    extraOrigins = [],
    access,
    sse = {},
    serveWeb: serveWebEnabled = webServingEnabled(process.env.BOTROOM_SERVE_WEB),
    workerPing = {},
    minimumAppleBuild = appleMinimumBuild(process.env.BOTROOM_APPLE_MINIMUM_BUILD),
    pagesShell = undefined,
    log = (message) => console.warn(message),
    realtimeDriver,
  }: HttpServerOptions = {},
) {
  const allowedOrigins = new Set(publicOrigin ? [publicOrigin, ...extraOrigins] : []);
  if (runtime.outboundPhone && publicOrigin && !runtime.outboundPhone.webhookBaseUrl) {
    runtime.outboundPhone.webhookBaseUrl = () => publicOrigin;
  }
  const privacy = runtime.privacy ?? (runtime.store?.db ? new Privacy(runtime.store) : null);
  const pagesHost = runtime.pages
    ? createPagesHost({
        pages: runtime.pages,
        pagesHost: runtime.pagesConfig.host,
        appOrigin: publicOrigin,
        botName: (id) => {
          try {
            return runtime.store.bot(id).name;
          } catch {
            return 'A bot';
          }
        },
        botFace: (id) => {
          try {
            return resolveFace(id, runtime.store.faces().get(id)).face;
          } catch {
            return null;
          }
        },
        ...(pagesShell ? { shell: pagesShell } : {}),
        timezone: () => runtime.store.settings().timezone ?? 'UTC',
      })
    : null;
  if (access?.people && typeof runtime.setPeople === 'function')
    runtime.setPeople(() => access.people());
  if (access?.setBotVisibility && privacy)
    access.setBotVisibility((key, botId) => botId !== '*' && privacy.canSeeBot(key, botId));
  const scopeKnowledge = () => {
    if (privacy && runtime.knowledge && typeof runtime.knowledge.permits !== 'function')
      runtime.knowledge.permits = (note, scope) => privacy.notePermitted(note, scope);
  };
  const web = serveWebEnabled ? (webCache ??= loadWebDist(webDist)) : null;
  const principalChecks = new WeakMap<Principal, () => Promise<boolean>>(),
    requestPrincipals = new WeakMap<object, Principal>();
  const application = composeApplication({ runtime, privacy, access, principalChecks });
  if (privacy) runtime.live?.describeChats(createChatRowReader({ runtime, privacy }));
  const httpApp = application
    ? createHttpApp(application, { sse, appleMinimumBuild: minimumAppleBuild })
    : null;
  const openByContext = new Map<string, Set<ServerResponse>>();
  const endOpen = (context: string) => {
    for (const res of openByContext.get(context) ?? []) res.destroy();
    openByContext.delete(context);
  };
  access?.onTokenRevoked?.((tokenId) => endOpen(`token:${tokenId}`));
  access?.onSessionEnded?.((context) => {
    endOpen(context);
    runtime.devices?.endSession(context);
    runtime.liveActivities?.endSession(context);
    runtime.push?.endSession(context);
  });
  const trackOpen = (context: string, res: ServerResponse) => {
    const set = openByContext.get(context) ?? new Set();
    openByContext.set(context, set);
    set.add(res);
    res.once('close', () => {
      set.delete(res);
      if (!set.size && openByContext.get(context) === set) openByContext.delete(context);
    });
  };
  const refusedWorkers = new Map<string, { until: number; more: number }>();
  const logRefusedWorker = (address: string, reason: string) => {
    const now = Date.now();
    const seen = refusedWorkers.get(address);
    if (seen && seen.until > now) {
      seen.more++;
      return;
    }
    if (!seen && refusedWorkers.size >= 1000) {
      for (const [key, value] of refusedWorkers)
        if (value.until <= now && !value.more) refusedWorkers.delete(key);
      if (refusedWorkers.size >= 1000) return;
    }
    refusedWorkers.set(address, { until: now + 60_000, more: 0 });
    const more = seen?.more ? `; ${seen.more} more refused in the minute before` : '';
    try {
      log(`Worker connection refused (401, ${reason}) from ${address}${more}.`);
    } catch {}
  };
  const server = createServer(
    createRequestListener({
      runtime,
      token,
      access,
      publicOrigin,
      allowedOrigins,
      web,
      serveWebEnabled,
      pagesHost,
      openPage,
      httpApp,
      privacy,
      principalChecks,
      requestPrincipals,
      scopeKnowledge,
      trackOpen,
      logRefusedWorker,
    }),
  );
  const workers = new WebSocketServer({
    noServer: true,
    maxPayload: 512 * 1024,
    closeTimeout: WORKER_CLOSE_TIMEOUT_MS,
  });
  const workerLiveness = watchWorkerLiveness(workers, workerPing);
  const viewRelay = application?.openBotComputerView ? new ViewRelay() : null;
  const phoneListenRelay = runtime.outboundPhone ? new OutboundPhoneListenRelay() : null;
  const realtimeVoiceRelay = runtime.voice
    ? new RealtimeVoiceRelay(
        {
          ...runtime,
          submit: (chatId, content, requestId, parentRun, options) =>
            runtime.submit(chatId, content, requestId, parentRun ?? null, {
              ...options,
              onAdmitted: (native) => {
                options?.onAdmitted?.(native);
                if (native.kind === 'run' && native.inputKind === 'botroom.input') {
                  runtime.chatOperationReferences?.bindOwnerRun?.({
                    account: options?.account ?? native.requester,
                    chatId,
                    nativeRequestId: native.requestId,
                    runId: native.runId,
                    source: 'voice',
                  });
                }
              },
            }),
        },
        realtimeDriver ? { createDriver: realtimeDriver } : {},
      )
    : null;
  access?.onSessionEnded?.((context) => {
    viewRelay?.endContext(context);
    phoneListenRelay?.endContext(context);
    realtimeVoiceRelay?.endContext(context);
  });
  const VIEW_SOCKET = /^\/api\/v1\/chats\/([^/]+)\/bot-computer\/view\/ws$/;
  const PHONE_LISTEN_SOCKET = /^\/api\/v1\/phone\/calls\/([^/]+)\/listen\/ws$/;
  const REALTIME_VOICE_SOCKET = /^\/api\/v1\/voice\/realtime\/ws$/;
  const sameOrigin = (origin: string | undefined, host: string | undefined) =>
    !!origin &&
    (publicOrigin
      ? allowedOrigins.has(origin) &&
        (allowedOrigins.size === 1 || new URL(origin).host === String(host).toLowerCase())
      : [`http://${host}`, `https://${host}`].includes(origin));
  const reject = (socket: Duplex, status: string) =>
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  async function viewSocket(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    chatId: string,
    params: URLSearchParams,
  ) {
    if (!viewRelay || !access) return reject(socket, '404 Not Found');
    if (!sameOrigin(req.headers.origin, req.headers.host)) return reject(socket, '403 Forbidden');
    const identity = await access.identity(req.headers as HeadersInit);
    if (!identity) return reject(socket, '401 Unauthorized');
    if ('token' in identity) return reject(socket, '403 Forbidden');
    const jobId = params.get('jobId');
    const mode = params.get('mode');
    if (!jobId || (mode !== 'control' && mode !== 'watch') || params.size !== 2)
      return reject(socket, '400 Bad Request');
    const account = accountKey(identity);
    const principal = Object.freeze({
      account,
      accountId: identity.accountId,
      context: identity.context,
      sessionStartedAt: identity.sessionStartedAt,
    });
    principalChecks.set(principal, async () => {
      const current = await access.identity(req.headers as HeadersInit);
      return (
        current?.context === identity.context &&
        current?.accountId === identity.accountId &&
        accountKey(current) === account
      );
    });
    viewRelay.browser(req, socket, head, identity.context, async (): Promise<ViewDecision> => {
      try {
        const target = await application!.openBotComputerView!(principal, chatId);
        return target.jobId === jobId && target.mode === mode
          ? target
          : { close: VIEW_CLOSE.ended, reason: 'The view no longer matches the current session.' };
      } catch (error) {
        if (!(error instanceof ApplicationFailure)) throw error;
        if (error.reason === 'no_person_session' || error.reason === 'view_unavailable')
          return { close: VIEW_CLOSE.ended, reason: error.message };
        return { close: VIEW_CLOSE.forbidden, reason: error.message };
      }
    });
  }
  async function phoneListenSocket(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    callId: string,
  ) {
    if (!phoneListenRelay || !runtime.outboundPhone || !access)
      return reject(socket, '404 Not Found');
    if (req.headers.origin && !sameOrigin(req.headers.origin, req.headers.host))
      return reject(socket, '403 Forbidden');
    const identity = await access.identity(req.headers as HeadersInit);
    if (!identity) return reject(socket, '401 Unauthorized');
    if ('token' in identity) return reject(socket, '403 Forbidden');
    const target = runtime.outboundPhone.listenTarget(accountKey(identity), callId);
    if (!target) return reject(socket, '404 Not Found');
    phoneListenRelay.connect(req, socket, head, identity.context, target.listenUrl);
  }
  async function realtimeVoiceSocket(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    params: URLSearchParams,
  ) {
    if (!realtimeVoiceRelay) return reject(socket, '404 Not Found');
    if (req.headers.origin && !sameOrigin(req.headers.origin, req.headers.host))
      return reject(socket, '403 Forbidden');
    let account: string;
    let context: string;
    if (access) {
      const identity = await access.identity(req.headers as HeadersInit);
      if (!identity) return reject(socket, '401 Unauthorized');
      if ('token' in identity) return reject(socket, '403 Forbidden');
      account = accountKey(identity);
      context = identity.context;
    } else {
      const host = new URL(`http://${req.headers.host ?? ''}`).hostname;
      if (token || !['127.0.0.1', 'localhost', '[::1]'].includes(host))
        return reject(socket, '404 Not Found');
      account = accountKey(null);
      context = 'local';
    }
    const chatId = params.get('chatId');
    if (!chatId) return reject(socket, '400 Bad Request');
    const chat = runtime.store.chat(chatId);
    if (!chat) return reject(socket, '404 Not Found');
    if (
      runtime.privacy &&
      (!runtime.privacy.canSeeChat(account, chatId) || !runtime.privacy.canSendIn(account, chatId))
    )
      return reject(socket, '403 Forbidden');
    const engineOverride = params.get('engine');
    realtimeVoiceRelay.connect(req, socket, head, {
      account,
      context,
      chatId,
      engineOverride,
    });
  }
  server.on('upgrade', (req, socket, head) => {
    void (async () => {
      if (pagesHost?.owns(req.headers.host)) {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        return;
      }
      const url = new URL(req.url!, 'http://worker.local');
      const view = VIEW_SOCKET.exec(url.pathname);
      if (view)
        return await viewSocket(req, socket, head, decodeURIComponent(view[1]!), url.searchParams);
      const phoneListen = PHONE_LISTEN_SOCKET.exec(url.pathname);
      if (phoneListen)
        return await phoneListenSocket(req, socket, head, decodeURIComponent(phoneListen[1]!));
      if (REALTIME_VOICE_SOCKET.test(url.pathname))
        return await realtimeVoiceSocket(req, socket, head, url.searchParams);
      const workerId = url.searchParams.get('workerId');
      const candidate = (req.headers.authorization || '').replace(/^Bearer /, '');
      const workerPath =
        url.pathname === '/api/worker/connect' ||
        (url.pathname === '/api/worker/view' && !!viewRelay);
      const reason = req.headers.origin
        ? 'browser origin'
        : !workerPath
          ? 'not the worker path'
          : !candidate
            ? 'no credential'
            : !runtime.execution.authenticate(workerId, candidate)
              ? 'credential not accepted'
              : null;
      if (reason) {
        logRefusedWorker(String(req.socket.remoteAddress || 'unknown'), reason);
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        return;
      }
      if (url.pathname === '/api/worker/view') {
        if (
          !viewRelay!.worker(req, socket, head, workerId as string, url.searchParams.get('ticket'))
        ) {
          logRefusedWorker(
            String(req.socket.remoteAddress || 'unknown'),
            'view ticket not accepted',
          );
          socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        }
        return;
      }
      workers.handleUpgrade(req, socket, head, (ws) => {
        workerLiveness.track(ws, workerId as string);
        runtime.execution.attach(workerId as string, ws);
      });
    })().catch(() => socket.destroy());
  });
  server.on('close', () => {
    workerLiveness.stop();
    workers.close();
    viewRelay?.close();
    phoneListenRelay?.close();
    realtimeVoiceRelay?.close();
  });
  return server;
}
