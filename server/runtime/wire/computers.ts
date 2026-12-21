import { BrowserTabs, T3Code } from '../../tools/index.ts';
import { Connectors } from '../../connectors/index.ts';
import { ScheduleRuns } from '../../work/index.ts';
import { Cloud, WorkerHostProvider, ownsAllHosts, ComputerTools } from '../../computers/index.ts';
import { egressWithBrowseOrigins } from '../../../workers/protocol/computer-egress.ts';
import { T3_CODE_CAPABILITY } from '../../../workers/protocol/t3-code.ts';
import { HAND_BACK_MESSAGE, WORKSPACE_OWNER, handBackOrigin } from '../../access/index.ts';
import { AccessReviews, TodoOperations } from '../../policy/index.ts';
import type { Late } from './late.ts';
import type { Supplied } from './options.ts';
import type { StoresStage } from './stores.ts';

type Before = Pick<Supplied, 'suppliedLocalTools' | 'cloudConfig' | 'cloudProvider'> &
  Pick<
    StoresStage,
    'store' | 'execution' | 'policy' | 'privacy' | 'libraryLinks' | 'chatOperationReferences'
  >;

export function wireComputers(before: Before, late: Late) {
  const {
    suppliedLocalTools,
    cloudConfig,
    cloudProvider,
    store,
    execution,
    policy,
    privacy,
    libraryLinks,
    chatOperationReferences,
  } = before;
  const cloudProviderName =
    process.env.BOTROOM_CLOUD_PROVIDER || (cloudConfig?.apiKey ? 'e2b' : 'worker');
  if (!['e2b', 'worker'].includes(cloudProviderName))
    throw new Error('BOTROOM_CLOUD_PROVIDER must be e2b or worker.');
  const cloud = new Cloud(store, {
    isTask: (chatId, rootRunId) => late.isTaskRoot(store.chat(chatId), rootRunId),
    provider:
      cloudProvider ||
      (cloudProviderName === 'worker'
        ? new WorkerHostProvider({
            execution,
            allowedWorkers: (process.env.BOTROOM_COMPUTER_HOSTS || '')
              .split(',')
              .map((id) => id.trim())
              .filter(Boolean),
            browseOrigins: (process.env.BOTROOM_BROWSE_ORIGINS || '')
              .split(',')
              .map((origin) => origin.trim())
              .filter(Boolean),
            timezone: () => store.settings().timezone,
          })
        : undefined),
    config: cloudConfig || {
      enabled: process.env.BOTROOM_CLOUD_ENABLED === 'true',
      apiKey: process.env.E2B_API_KEY,
      budgetMinutes: Number(process.env.BOTROOM_CLOUD_BUDGET_MINUTES || 0),
      template: process.env.BOTROOM_E2B_TEMPLATE || 'desktop',
      allowedBots: (process.env.BOTROOM_CLOUD_BOTS || '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    },
  });
  cloud.policy = policy;
  cloud.manager.egressFor = ({ botId, account }) => {
    if (!botId || !policy) return [];
    const hosts = policy
      .egressCapabilitiesFor(account, botId)
      .flatMap((capability) =>
        Array.isArray(capability.scope?.hosts) ? capability.scope.hosts : [],
      )
      .filter((host) => typeof host === 'string' && host !== '*');
    const provider = cloud.manager.provider;
    return egressWithBrowseOrigins(
      [...new Set(hosts)],
      provider instanceof WorkerHostProvider ? provider.browseOrigins : [],
    );
  };
  cloud.manager.egressGrants = ({ botId, account }) => {
    const grants: Record<string, string> = {};
    if (!botId || !policy) return grants;
    for (const capability of policy.egressCapabilitiesFor(account, botId)) {
      for (const host of Array.isArray(capability.scope?.hosts) ? capability.scope.hosts : []) {
        const key = typeof host === 'string' ? host.trim().toLowerCase() : '';
        if (key && key !== '*' && !Object.hasOwn(grants, key)) grants[key] = capability.id;
      }
    }
    return grants;
  };
  cloud.manager.doorHostsFor = ({ leaseId }) => policy.given.doorHosts(leaseId);
  const egressRefusals = new Map<string, Set<string>>();
  cloud.manager.provider.onEgressDenied = ({ workerId, botId, jobId }, denials) => {
    let bot = null;
    try {
      bot = botId ? store.bot(botId) : null;
    } catch {
      bot = null;
    }
    const chat =
      typeof jobId === 'string'
        ? (store.db.prepare('SELECT chatId FROM cloud_bindings WHERE id=?').get(jobId) as
            | { chatId: string }
            | undefined)
        : null;
    for (const denial of denials) {
      try {
        policy.recordBlockedEgress({
          workerId,
          botId: bot?.id ?? null,
          chatId: chat?.chatId ?? null,
          jobId,
          host: denial.host,
          reason: denial.reason,
          at: denial.at,
        });
      } catch {}
      if (denial.reason === 'not_allowed') egressRefusals.get(jobId!)?.add(denial.host);
    }
  };
  if (cloud.manager.provider instanceof WorkerHostProvider) {
    cloud.hostsAllowed = (account) => ownsAllHosts(execution.workers(), account);
    cloud.manager.provider.onEgressCrossings = ({ workerId, botId }, crossings) => {
      const chats = new Map<string, { chatId: string; botId: string } | null>();
      const chatOf = (jobId: string) => {
        if (!chats.has(jobId))
          chats.set(
            jobId,
            (store.db.prepare('SELECT chatId,botId FROM cloud_bindings WHERE id=?').get(jobId) as
              | { chatId: string; botId: string }
              | undefined) ?? null,
          );
        return chats.get(jobId);
      };
      policy.recordCrossings(
        crossings.map((crossing) => ({
          tunnelId: crossing.id,
          jobId: crossing.jobId,
          workerId,
          botId: chatOf(crossing.jobId)?.botId ?? botId,
          chatId: chatOf(crossing.jobId)?.chatId ?? null,
          host: crossing.host,
          capabilityId: crossing.capabilityId,
          reason: crossing.range ? `private range ${crossing.range}` : crossing.kind,
          openedAt: crossing.openedAt,
          closed: crossing.closed,
          bytesOut: crossing.bytesOut,
          bytesIn: crossing.bytesIn,
        })),
      );
    };
  } else if (!cloudProvider && cloudProviderName === 'e2b') {
    cloud.hostsAllowed = (account) => account === WORKSPACE_OWNER;
    cloud.hostsRefusal =
      'Cloud bot computers here run on the workspace owner’s E2B account, so they aren’t available to your requests. Nothing was started.';
  }
  const sayWorkStopped = async (chatId: string, account: string, jobId: string) => {
    if (late.closing || store.run(chatId)) return;
    try {
      const { botId, parentId } = store.chat(chatId);
      const desk =
        late.record.deskOf(chatId) ??
        late.desks.current(botId, account)?.id ??
        (parentId && late.record.deskOf(parentId));
      if (!desk) return;
      const { name } = store.bot(botId);
      await late.deskMessage(desk, {
        id: `handback-${jobId}-${Date.now()}`,
        origin: 'wake',
        runId: store.latestRun(chatId)?.id,
        text: `You handed ${name}’s computer back. The background work that used it can’t continue by itself, so nothing is running now. What you did there is kept for the next time ${name} uses that computer. To carry on now, ask ${name} to continue.`,
      });
      late.live.touch();
    } catch (error) {
      store.log(chatId, 'handback', `Hand-back notice failed: ${(error as Error).message}`);
    }
  };
  Object.assign(cloud, {
    ownerOf: (botId) => privacy.botOwner(botId),
    hostNames: () => execution.workers().map((worker) => ({ id: worker.id, name: worker.name })),
    computerAudit: (entry) => execution.access.record(entry),
    onStateChange: (chatId, botId) => {
      if (late.closing) return;
      late.tell('chat.updated', { chatId, botId }, privacy.chatAudience(chatId));
    },
    onHandBack: ({ chatId, account, jobId, needsHuman }) => {
      if (late.closing || store.run(chatId)) return;
      const latest = store.latestRun(chatId);
      if (!needsHuman && !latest) return;
      const origin = handBackOrigin(store.db, {
        jobId,
        chatId,
        latestRootId: latest?.rootRunId ?? null,
      });
      if (!origin) return void sayWorkStopped(chatId, account, jobId);
      void Promise.resolve(
        late.submit(chatId, HAND_BACK_MESSAGE, `handback-${jobId}-${Date.now()}`, null, {
          ...origin,
          account,
          ...(origin.source === 'owner'
            ? {
                onAdmitted: (native) => {
                  if (native.kind === 'run' && native.inputKind === 'botroom.input') {
                    chatOperationReferences.bindOwnerRun({
                      account,
                      chatId,
                      nativeRequestId: native.requestId,
                      runId: native.runId,
                      source: 'handback',
                    });
                  }
                },
              }
            : {}),
        }),
      ).catch(() => sayWorkStopped(chatId, account, jobId));
    },
  } satisfies Partial<Cloud>);
  const accessReviews = new AccessReviews(store, execution, policy, cloud);
  const todoOperations = new TodoOperations(store, execution);
  const computerTools = new ComputerTools(store.db, execution);
  const connectors = new Connectors({
    execution,
    privacy,
    policy,
    store,
    library: libraryLinks,
    emailOf: (account) => late.people().find((person) => person.key === account)?.email ?? null,
  });
  const browserTabs = new BrowserTabs({ execution, privacy, given: policy.given });
  const t3Code = new T3Code({ db: store.db, execution, privacy });
  policy.applyAccess = (payload, revision) => accessReviews.apply(payload, revision);
  policy.changed = () => {
    accessReviews.refreshBudget();
    todoOperations.revalidate();
    execution.tick();
    void cloud
      .revokePolicy()
      .catch(() =>
        store.log(
          null,
          'policy',
          'Cloud cancellation outcome requires inspection. Future actions remain fenced.',
        ),
      );
    void cloud
      .refreshEgress()
      .catch(() =>
        store.log(
          null,
          'policy',
          'A policy change could not be pushed to bot computers now. Their next action uses it.',
        ),
      );
  };
  const localTools = suppliedLocalTools || {
    status: () => {
      const t3Workers = execution
        .workers()
        .filter(
          (w) =>
            !w.revoked &&
            (w.inventory.capabilities?.includes(T3_CODE_CAPABILITY) ||
              w.inventory.installed?.includes('t3')),
        );
      return [
        {
          id: 'ms-todo',
          name: 'Microsoft To Do',
          available: execution
            .workers()
            .some((w) => w.online && w.inventory.capabilities?.includes('tool:ms-todo')),
          permissions: 'Read-only',
          description: 'Runs on one of your computers, never on the server.',
        },
        ...(t3Workers.length
          ? [
              {
                id: 't3_code',
                name: 'T3 Code',
                available: t3Workers.some(
                  (w) => w.online && w.inventory.capabilities?.includes(T3_CODE_CAPABILITY),
                ),
                tool: 't3_thread',
                description:
                  'Start, message, inspect, or list T3 Code threads (with provider, model, options, and worktree) on a paired computer; start/send returns the link immediately and watches in the background.',
              },
            ]
          : []),
      ];
    },
  };
  const scheduleRuns = new ScheduleRuns(store);
  return {
    cloud,
    egressRefusals,
    accessReviews,
    todoOperations,
    computerTools,
    connectors,
    browserTabs,
    t3Code,
    localTools,
    scheduleRuns,
  };
}

export type ComputersStage = ReturnType<typeof wireComputers>;
