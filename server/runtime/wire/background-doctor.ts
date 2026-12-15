import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createDreamGenerator } from '../../memory/index.ts';
import { WORKSPACE_OWNER } from '../../access/index.ts';
import { toolEffect } from '../../policy/index.ts';
import {
  Doctor,
  DoctorNightly,
  DoctorJudge,
  JUDGE_SYSTEM_PROMPT,
  DoctorRetention,
} from '../../doctor/index.ts';
import { ConnectorChecks, clearsSignInFailure } from '../../connectors/index.ts';
import { BlockedRequests } from '../../work/index.ts';
import { DEFAULT_SEARCH_PROVIDER } from '../../tools/index.ts';
import type { Late } from './late.ts';
import type { BackgroundInput } from './background-options.ts';

type Extra = { dreamSourceEligible(id: string): boolean };

export function wireDoctor(before: BackgroundInput, late: Late, extra: Extra) {
  const {
    doctorOptions,
    clock,
    store,
    knowledge,
    execution,
    policy,
    requesters,
    privacy,
    groups,
    piStorage,
    cloud,
    connectors,
    scheduleRuns,
    modelFallback,
    utilityModels,
    jobChoices,
    dreamPreference,
    botOwner,
    submissionStarts,
    events,
    live,
    isBusy,
    RETRY_FAILED,
    RETRY_STALE,
    retryDoctorTurn,
    retryState,
    handoffState,
    handoffRefusal,
    handoffToolsRan,
    resendHandoff,
    recoveryContext,
  } = before;
  const { dreamSourceEligible } = extra;
  late.doctor = new Doctor(store, {
    retryTurn: retryDoctorTurn,
    retryState: (chat) => retryState(chat, RETRY_FAILED, { slices: true }),
    staleMessage: RETRY_STALE,
    requesters,
    privacy,
    groups,
    piStorage,
    ctx,
    failures: (runId) => modelFallback.failure(runId),
    changed: (chatId, asker) => {
      const audience = [WORKSPACE_OWNER];
      events.publish('settings.changed', { key: 'doctor' }, { audience });
      if (chatId && asker === WORKSPACE_OWNER) {
        try {
          events.publish('chat.updated', { chatId, botId: store.chat(chatId).botId }, { audience });
        } catch {}
      }
      live.touch();
    },
    handoffs: {
      state: handoffState,
      refusal: handoffRefusal,
      toolsRan: handoffToolsRan,
      resend: resendHandoff,
    },
    busy: async (id) => submissionStarts.has(id) || (await isBusy(id)),
    ...doctorOptions,
  });
  const connectorChecks = new ConnectorChecks({
    execution,
    store,
    now: clock,
    appCovers: (owner, service, email) => {
      const tool = {
        drive: 'google_drive_search',
        calendar: 'google_calendar_events',
        sheets: 'google_sheets_read',
      }[service];
      return !!tool && before.appConnections.readyForRead(owner, tool, email);
    },
    changed: () => late.doctor.changed(null, WORKSPACE_OWNER),
    event: (detail) => late.doctor.event(null, WORKSPACE_OWNER, 'connector_check', detail),
    ...doctorOptions.connectorChecks,
  });
  late.blockedRequests = new BlockedRequests(store, late.continuations, {
    capture: (chatId, run, target) => {
      if (!run || store.run(chatId)?.id !== run.id) return null;
      if (
        target.kind === 'search-key' &&
        (scheduleRuns.forTask(chatId) || !before.personRequested(store.chat(chatId)))
      )
        return null;
      return recoveryContext(chatId, run.rootRunId);
    },
    current: (row) => {
      const context = recoveryContext(row.chatId, row.rootRunId);
      return context?.account === row.account && context.scope === row.scope;
    },
    ready: (target, row) => {
      const chat = store.chat(row.chatId),
        bot = store.bot(chat.botId);
      if (
        policy.decide(toolEffect(target.operation, {}), [...chat.lineage, bot.id]).decision !==
        'allow'
      )
        return false;
      if (target.kind === 'search-key') {
        if (scheduleRuns.forTask(row.chatId)) return false;
        try {
          return (
            target.provider === DEFAULT_SEARCH_PROVIDER &&
            !!before.webSearch.credentials
              .forAccount(row.account, target.provider)
              .credential?.get()
          );
        } catch {
          return false;
        }
      }
      if (target.kind === 'computer') {
        const binding = store.db
          .prepare('SELECT * FROM cloud_bindings WHERE id=?')
          .get(target.jobId) as { chatId: string; rootId: string; owner: number } | undefined;
        const job = cloud.manager.data.jobs[target.jobId];
        if (!job || job.rootId !== row.rootRunId || job.status !== 'waiting_resource') {
          late.continuations.cancelExternal('blocked', row.id);
          return false;
        }
        if (
          !binding ||
          binding.owner ||
          binding.chatId !== row.chatId ||
          binding.rootId !== row.rootRunId ||
          !cloud.manager.enabled ||
          !cloud.hostsAllowed(row.account)
        )
          return false;
        if (cloud.manager.homeClears.pending(bot.id)) return false;
        if (
          store.db
            .prepare('SELECT account FROM cloud_binding_requesters WHERE id=?')
            .get(target.jobId)?.account !== row.account ||
          store.db.prepare('SELECT 1 FROM cloud_cancelled_roots WHERE rootId=?').get(row.rootRunId)
        )
          return false;
        return (
          cloud.manager.provider
            .hosts?.()
            .some((host) => host.inventory.capabilities.includes('computer:persistent')) === true
        );
      }
      if ((target as { kind: string }).kind === 'schedule-read') {
        late.continuations.cancelExternal('blocked', row.id);
        return false;
      }
      if (target.kind !== 'connector') return false;
      if (!connectors.recoveryRoute(target, chat, row.account)) return false;
      const check = store.db
        .prepare(
          'SELECT code,checked FROM connector_checks WHERE account=? AND workerId=? AND email=? AND service=?',
        )
        .get(row.account, target.workerId, target.email, target.service) as
        | { code: string; checked: number }
        | undefined;
      return clearsSignInFailure(check, row.blockedAt);
    },
  });
  cloud.manager.onUnavailable = (jobId) => {
    const binding = store.db.prepare('SELECT * FROM cloud_bindings WHERE id=?').get(jobId) as
      | { chatId: string; rootId: string; owner: number }
      | undefined;
    const run = binding && !binding.owner ? store.run(binding.chatId) : null;
    if (run && binding && run.rootRunId === binding.rootId)
      late.blockedRequests.watch(binding.chatId, run, {
        kind: 'computer',
        operation: 'cloud_acquire',
        jobId,
      });
  };
  connectors.onBlocked = ({ operation, route, chat, account, run, problem, watch = true }) => {
    const service = { drive_search: 'drive', calendar_read: 'calendar', sheet_read: 'sheets' }[
      operation
    ];
    connectorChecks.record(
      account,
      { id: route.workerId, name: route.computer },
      route.googleAccount,
      service,
      problem,
    );
    return watch
      ? late.blockedRequests.watch(chat.id, run, {
          kind: 'connector',
          operation,
          workerId: route.workerId,
          email: route.googleAccount,
          service,
        })
      : false;
  };
  connectors.onReadSuccess = ({ operation, route, account, run }) => {
    const service = { drive_search: 'drive', calendar_read: 'calendar', sheet_read: 'sheets' }[
      operation
    ];
    connectorChecks.record(
      account,
      { id: route.workerId, name: route.computer },
      route.googleAccount,
      service,
      null,
    );
    if (run)
      late.blockedRequests.satisfied(run.rootRunId, {
        kind: 'connector',
        workerId: route.workerId,
        email: route.googleAccount,
        service,
      });
  };
  late.doctorNightly = new DoctorNightly(store, late.doctor, {
    changed: () => late.doctor.changed(null, WORKSPACE_OWNER),
    connectorChecks,
    ...doctorOptions.nightly,
  });
  const doctor = Object.assign(late.doctor, { nightly: late.doctorNightly });
  late.doctorJudge = new DoctorJudge(store, late.doctor, {
    knowledge,
    dreamEligible: dreamSourceEligible,
    generate:
      doctorOptions.judge?.generate ??
      createDreamGenerator(
        utilityModels('dreaming', botOwner),
        jobChoices(botOwner),
        dreamPreference(botOwner),
        undefined,
        { systemPrompt: JUDGE_SYSTEM_PROMPT, maxTokens: 1200 },
      ),
    input: async (chatId, run) => {
      const record = await piStorage.submissionByRequest(chatId, run.requestId, ctx);
      const saved =
        record?.entry === undefined
          ? null
          : (await piStorage.entry(chatId, record.entry, ctx))?.entry;
      const message = saved?.model?.find((value) => value.role === 'user');
      const text =
        typeof message?.content === 'string' ? message.content : message?.content?.[0]?.text;
      return saved?.kind === 'botroom.input' &&
        saved.data?.runId === run.id &&
        typeof text === 'string' &&
        Number.isSafeInteger(saved.id)
        ? { text, entryId: saved.id as number }
        : null;
    },
    ...(doctorOptions.judge?.timeoutMs === undefined
      ? {}
      : { timeoutMs: doctorOptions.judge.timeoutMs }),
    now: late.doctor.now,
  });
  late.doctor.judge = late.doctorJudge;
  late.doctor.retention = new DoctorRetention(store, late.doctor);
  void late.doctor
    .recover()
    .catch(() =>
      store.log(
        null,
        'doctor',
        'Looking for failed replies to retry did not finish; it will look again.',
      ),
    );
  return { doctor, connectorChecks };
}
