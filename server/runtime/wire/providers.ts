import { createHash } from 'node:crypto';
import { AppConnections, ComposioClient, Mail, McpServerManager } from '../../connectors/index.ts';
import { wirePersonalConnectors } from './apple-health.ts';
import { WORKSPACE_OWNER } from '../../access/index.ts';
import {
  CHATGPT,
  ProviderKeys,
  Credentials,
  Vault,
  CredentialRequests,
} from '../../vault/index.ts';
import {
  REASONING_PROVIDERS,
  subscriptionModels,
  subscriptionChoices,
  createSubscriptionRuntime,
  subscriptionAuthPath,
  SubscriptionAccounts,
  OpenRouter,
  OPENROUTER,
  CustomProviders,
  createModelRouting,
} from '../../models/index.ts';
import { Costs, currentMonthStart, CostBudgets } from '../../spend/index.ts';
import { Voice, OutboundPhone } from '../../voice/index.ts';
import { KeyedLock } from '../../store/index.ts';
import { createMediaProxy, HomeBackedSearch, homeFirecrawl, JobSearch } from '../../tools/index.ts';
import type { Cloud } from '../../computers/index.ts';
import type { ClientSurface } from '../../conversation/index.ts';
import { parseClientSurface } from '../../conversation/index.ts';
import type { Late } from './late.ts';
import type { SubscriptionRuntime } from '../../models/index.ts';
import type { Supplied, OpenedSubscription, RuntimeOptions } from './options.ts';
import type { StoresStage } from './stores.ts';
import type { ComputersStage } from './computers.ts';
import { reconnectPlace } from './reconnect-place.ts';

type Before = Pick<
  Supplied,
  | 'directory'
  | 'suppliedModels'
  | 'modelChoices'
  | 'suppliedSubscriptionAccount'
  | 'subscriptionFetch'
  | 'keySecret'
  | 'openrouterOptions'
  | 'voiceOptions'
  | 'customProviderOptions'
  | 'webSearchOptions'
  | 'jobSearchOptions'
  | 'homeAssistantOptions'
  | 'appConnectionOptions'
  | 'mediaOptions'
  | 'clock'
> &
  Pick<StoresStage, 'store' | 'execution' | 'policy' | 'requesters' | 'privacy'> &
  Pick<ComputersStage, 'cloud' | 'connectors'>;

export async function wireProviders(before: Before, late: Late) {
  const {
    directory,
    suppliedModels,
    modelChoices,
    suppliedSubscriptionAccount,
    subscriptionFetch,
    keySecret,
    openrouterOptions,
    voiceOptions,
    customProviderOptions,
    webSearchOptions,
    jobSearchOptions,
    homeAssistantOptions,
    appConnectionOptions,
    mediaOptions,
    clock,
    store,
    execution,
    policy,
    requesters,
    privacy,
    cloud,
    connectors,
  } = before;
  const liveSubscriptionFetch =
    subscriptionFetch !== undefined
      ? subscriptionFetch
      : suppliedModels || suppliedSubscriptionAccount
        ? null
        : globalThis.fetch;
  const openSubscription = async (account: string): Promise<OpenedSubscription> => {
    const opened = await subscriptionAccount(account);
    if (opened.choices) {
      const raw = opened.models,
        given = opened.choices;
      return { models: raw, guarded: raw, choices: async () => given() };
    }
    const raw = opened.models;
    return {
      models: raw,
      guarded: subscriptionModels(raw),
      choices: async () =>
        subscriptionChoices(raw, {
          fetch: liveSubscriptionFetch,
          cached: () => subscriptions.cachedLiveModels('openai'),
          onLive: (live) => subscriptions.rememberLiveModels(live),
        }),
    };
  };
  const subscriptionAccount: NonNullable<RuntimeOptions['subscriptionAccount']> =
    suppliedSubscriptionAccount ||
    (suppliedModels
      ? () =>
          modelChoices
            ? { models: suppliedModels, choices: () => [...modelChoices] }
            : { models: suppliedModels as SubscriptionRuntime }
      : async (account) => ({
          models: await createSubscriptionRuntime({
            authPath: subscriptionAuthPath(
              directory,
              account,
              process.env.PI_AUTH_PATH,
              WORKSPACE_OWNER,
            ),
          }),
        }));
  late.tell = () => {};
  const subscriptions = new SubscriptionAccounts({
    db: store.db,
    owner: WORKSPACE_OWNER,
    open: openSubscription,
    now: clock,
    household: () => credentials.shared(CHATGPT),
    report: (message) => store.log(null, 'subscription', message),
    onChange: () => {
      late.choices = subscriptions.catalog();
    },
    onStatus: (account) => late.tell('settings.changed', { key: 'subscription' }, [account]),
    onSignedIn: (account, provider) => modelFallback.clearLimit(account, provider),
    shared:
      suppliedModels && !suppliedSubscriptionAccount
        ? await openSubscription(WORKSPACE_OWNER)
        : null,
  });
  late.choices = [];
  await subscriptions.init();
  late.choices = subscriptions.catalog();
  const owned = subscriptions.entry(WORKSPACE_OWNER) ?? (await subscriptions.load(WORKSPACE_OWNER));
  const models = owned.models;
  const rawGuardedModels = owned.guarded;
  const costs = new Costs(store.db);
  execution.costs = costs;
  execution.costFault = () =>
    store.log(null, 'costs', 'A coding agent usage record could not be saved.');
  execution.runOfJob = (job) =>
    (
      store.db
        .prepare(
          'SELECT id FROM runs WHERE chatId=? AND created<=? ORDER BY created DESC, rowid DESC LIMIT 1',
        )
        .get(job.chatId, job.created) as { id: string } | undefined
    )?.id ?? null;
  const providerKeys = new ProviderKeys(store.db, keySecret);
  const credentials = new Credentials({ db: store.db, keys: providerKeys, owner: WORKSPACE_OWNER });
  const vault = new Vault(store.db, keySecret);
  const media = createMediaProxy({ secret: keySecret, ...mediaOptions });
  execution.secrets = vault;
  policy.secrets = vault;
  cloud.secrets = vault;
  policy.owns = (account, botId) => botId !== undefined && privacy.ownsBot(account, botId);
  policy.cutOver();
  const chatSurfaces = new Map<string, ClientSurface>();
  const noteClientSurface = (chatId: string, value: unknown) => {
    const parsed = parseClientSurface(value);
    if (parsed && chatId) chatSurfaces.set(chatId, parsed);
  };
  const clientSurface = (chatId: string): ClientSurface | null => chatSurfaces.get(chatId) ?? null;
  const credentialRequests = new CredentialRequests(store, vault, { policy, privacy });
  vault.owns = (account, botId) => privacy.ownsBot(account, botId);
  const periodStart = () => currentMonthStart(Date.now(), store.settings().timezone);
  const budgets = new CostBudgets(store.db, { costs, periodStart });
  Object.assign(cloud, {
    costs,
    budgets,
    periodStart,
    accountOfRoot: (rootId) => requesters.root(rootId),
    costFault: () => store.log(null, 'costs', 'A computer time record could not be saved.'),
  } satisfies Partial<Cloud>);
  budgets.track('cloud_computer', (account) => cloud.pendingMicros(account));
  const openrouter = new OpenRouter({
    db: store.db,
    keys: providerKeys,
    credentials,
    costs,
    periodStart,
    budgets,
    catalog: () => {
      try {
        return models.getModels(OPENROUTER);
      } catch {
        return [];
      }
    },
    ...openrouterOptions,
  });
  const guardedModels = new Proxy(rawGuardedModels, {
    get(target, key) {
      if (key === 'getModel')
        return (provider: string, id: string | null | undefined) =>
          target.getModel(provider, id) ??
          (provider === OPENROUTER && typeof id === 'string'
            ? openrouter.resolverModel(id)
            : REASONING_PROVIDERS.has(provider)
              ? subscriptions.resolverModel(provider, id)
              : undefined);
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const customProviders = new CustomProviders({
    db: store.db,
    keys: providerKeys,
    credentials,
    ...customProviderOptions,
  });
  const voice = new Voice({
    db: store.db,
    keys: providerKeys,
    credentials,
    costs,
    budgets,
    periodStart,
    report: (message) => store.log(null, 'costs', message),
    ...voiceOptions,
  });
  const outboundPhone = new OutboundPhone(store, providerKeys, { now: clock });
  const webSearch = new HomeBackedSearch(
    {
      keys: providerKeys,
      credentials,
      costs,
      budgets,
      periodStart,
      report: (message) => store.log(null, 'costs', message),
      ...webSearchOptions,
    },
    homeFirecrawl(),
  );
  const jobSearch = new JobSearch({
    vault,
    credentials,
    record: (event) => costs.record({ source: 'web_search', currency: 'USD', ...event }),
    ...jobSearchOptions,
  });
  const { homeAssistant, appleHealth, assertPrivateConnection } = wirePersonalConnectors({
    store,
    privacy,
    policy,
    providerKeys,
    homeAssistantOptions,
    clock,
  });
  const appConnectionLocks = new KeyedLock();
  const googleId = process.env.BOTROOM_GOOGLE_CLIENT_ID,
    googleSecret = process.env.BOTROOM_GOOGLE_CLIENT_SECRET;
  const authorizeConnectionWrite =
    (
      prefix: string,
    ): NonNullable<ConstructorParameters<typeof AppConnections>[0]['authorizeWrite']> =>
    (account, request, context) =>
      policy.decideToolCall({
        name: request.name,
        args: request.args,
        review: request.review,
        chatId: context.chatId,
        botId: context.botIds.at(-1)!,
        account,
        principals: context.botIds,
        rootRunId: context.rootRunId,
        trust: context.trust,
        requestKey: `${prefix}-${context.taskId}`,
        deadline: context.deadline,
      });
  const appConnections = new AppConnections({
    db: store.db,
    key: keySecret || '',
    broker: process.env.BOTROOM_COMPOSIO_API_KEY
      ? new ComposioClient({
          key: process.env.BOTROOM_COMPOSIO_API_KEY,
          googleClient:
            googleId && googleSecret
              ? { clientId: googleId, clientSecret: googleSecret }
              : undefined,
        })
      : null,
    assertPrivate: assertPrivateConnection,
    lock: (key, work) => appConnectionLocks.run(key, work),
    allowance: Number.parseInt(process.env.BOTROOM_COMPOSIO_MONTHLY_CALLS ?? '', 10) || undefined,
    authorizeWrite: authorizeConnectionWrite('write'),
    onWriteOutcome: (cardId, outcome) => policy.noteToolOutcome(cardId, outcome),
    place: reconnectPlace(store.db, privacy),
    changed: () => late.live?.touch(),
    onReconnected: (connection) => {
      const tools =
        connection.toolkit === 'googlesuper'
          ? ['mail_search', 'calendar_read']
          : connection.toolkit === 'gmail'
            ? ['mail_search']
            : connection.toolkit === 'googlecalendar'
              ? ['calendar_read']
              : undefined;
      const resumed = late.arrivals?.sources.resumeForAccount(connection.owner, tools) ?? 0;
      late.live?.touch();
      if (resumed > 0 && !late.closing) void late.arrivals?.runner.tick().catch(() => {});
    },
    ...appConnectionOptions,
  });
  const mcpServers = new McpServerManager({
    db: store.db,
    keys: providerKeys,
    assertPrivate: assertPrivateConnection,
    lock: (key, work) => appConnectionLocks.run(key, work),
    authorizeWrite: authorizeConnectionWrite('mcp'),
  });
  const mail = new Mail({
    key: keySecret || '',
    apps: appConnections,
    workers: () => execution.workers(),
    assertPrivate: assertPrivateConnection,
    cancelLocal: (jobId) => execution.cancel(jobId),
    localSearch: async (route, query, context) => {
      const worker = execution.workers().find((worker) => worker.id === route.workerId);
      if (!worker) return { problem: { status: 'not_available' } };
      const chat = store.chat(context.chatId),
        bot = store.bot(context.botIds.at(-1)!);
      return connectors.runRead(
        'mail_search',
        { query, limit: 25 },
        {
          cli: 'mxr',
          workerId: route.workerId,
          computer: worker.name,
          googleAccount: route.account,
          principals: context.botIds,
          route: `Mail (${route.account}) on ${worker.name}`,
        },
        {
          chat,
          bot,
          account: worker.account,
          requestId: `mail-${createHash('sha256')
            .update(JSON.stringify([context.taskId, route.account]))
            .digest('hex')}`,
        },
      );
    },
  });
  policy.homeHost = (account) => homeAssistant.host(account);
  policy.ownAddresses = (account) => [
    ...late
      .people()
      .filter((person) => person.key === account)
      .map((person) => person.email),
    ...appConnections.mailAddresses(account),
  ];
  policy.connectedReadTool = (account, host) => {
    const workers = execution
      .workers()
      .filter((worker) => worker.account === account && !worker.revoked);
    const hasCli = (cli: 'mxr' | 'gog' | 'gws') =>
      workers.some((worker) => (worker.inventory?.connectors?.[cli]?.accounts?.length ?? 0) > 0);
    const hasTodo = () => workers.some((worker) => worker.capabilities?.includes('tool:ms-todo'));
    if (
      ['gmail.com', 'mail.google.com', 'gmail.googleapis.com'].includes(host) &&
      (appConnections.connected(account, 'gmail_search') || hasCli('mxr'))
    )
      return 'mail_search and mail_read';
    if (
      host === 'calendar.google.com' &&
      (appConnections.connected(account, 'google_calendar_events') ||
        hasCli('gog') ||
        hasCli('gws'))
    )
      return 'calendar_read';
    if (
      host === 'drive.google.com' &&
      (appConnections.connected(account, 'google_drive_search') || hasCli('gog') || hasCli('gws'))
    )
      return 'drive_search';
    if (host === 'www.googleapis.com') {
      const tools = [
        ...(appConnections.connected(account, 'google_calendar_events') ||
        hasCli('gog') ||
        hasCli('gws')
          ? ['calendar_read']
          : []),
        ...(appConnections.connected(account, 'google_drive_search') ||
        hasCli('gog') ||
        hasCli('gws')
          ? ['drive_search']
          : []),
      ];
      if (tools.length) return tools.join(' or ');
    }
    if (
      ['sheets.google.com', 'sheets.googleapis.com'].includes(host) &&
      (appConnections.connected(account, 'google_sheets_read') || hasCli('gog') || hasCli('gws'))
    )
      return 'sheet_read';
    if (
      ['docs.google.com', 'docs.googleapis.com'].includes(host) &&
      appConnections.connected(account, 'google_docs_read')
    )
      return 'doc_read';
    if (['to-do.live.com', 'to-do.office.com', 'graph.microsoft.com'].includes(host) && hasTodo())
      return 'ms_todo';
    return null;
  };
  const runReasoning = new Map<string, 'low' | 'medium' | 'high'>();
  const setRunReasoning = (runId: string, level: 'low' | 'medium' | 'high') => {
    runReasoning.set(runId, level);
    if (runReasoning.size > 512) {
      const oldest = runReasoning.keys().next().value;
      if (oldest) runReasoning.delete(oldest);
    }
  };
  const requestOf = (chatId: string) => {
    const run = store.run(chatId) ?? store.latestRun(chatId);
    return run
      ? {
          account: requesters.root(run.rootRunId),
          runId: run.id,
          chatId,
          botId: store.chat(chatId).botId,
          reasoning: runReasoning.get(run.id) ?? null,
        }
      : null;
  };
  const {
    usableModels,
    usableModelsNow,
    modelFallback,
    modelName,
    routesNow,
    routesFor,
    fallback,
    elsewhere,
  } = createModelRouting({
    store,
    subscriptions,
    openrouter,
    customProviders,
    credentials,
    guardedModels,
    get choices() {
      return late.choices;
    },
    get live() {
      return late.live;
    },
  });
  return {
    subscriptions,
    guardedModels,
    models,
    costs,
    providerKeys,
    credentials,
    vault,
    media,
    credentialRequests,
    noteClientSurface,
    clientSurface,
    periodStart,
    budgets,
    openrouter,
    customProviders,
    voice,
    outboundPhone,
    webSearch,
    jobSearch,
    homeAssistant,
    appleHealth,
    assertPrivateConnection,
    appConnections,
    mcpServers,
    mail,
    requestOf,
    setRunReasoning,
    fallback,
    routesNow,
    modelFallback,
    modelName,
    usableModels,
    routesFor,
    usableModelsNow,
    elsewhere,
  };
}

export type ProvidersStage = Awaited<ReturnType<typeof wireProviders>>;
