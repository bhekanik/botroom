import {
  BotComputerAcquire,
  BotComputerAction,
  BotComputerActions,
  BotComputerActionsQuery,
  BotComputerActed,
  BotComputerLease,
  BotComputerRelease,
  BotComputerReleased,
  BotComputerStopped,
  BotComputerClear,
  BotComputerClearReceipt,
  BotComputerControl,
  BotComputerDismissTakeover,
  BotComputerHandback,
  BotComputerTakeover,
  BotComputerTakeoverDismissed,
  ComputerAccess,
  ComputerAccessChanged,
  ComputerEnroll,
  ComputerEnrollment,
  ComputerEnrollmentProgress,
  ComputerBoundaryChecked,
  ComputerRevoked,
  ComputerTools,
  ComputerToolsChanged,
  ComputerToolsUndo,
  JobAccepted,
  NoBody,
  JobCancelled,
  JobEvents,
  JobEventsQuery,
  JobSubmit,
  NativeSessionReset,
  NativeSessionResetDone,
  PrivateRangeChanged,
  PrivateRangeSet,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure, requireBot } from '../access/index.ts';
import { viewAssetPath } from '../computers/index.ts';
import type { PersonView, ViewAsset } from '../computers/index.ts';
import {
  createViewerAssetCache,
  readViewerDocument,
  viewerUnavailable,
} from './computer-view-document.ts';
import { parseInput, runtimeFailure, sessionOnly } from './refusals.ts';
import type { ComputerDependencies } from './computers-types.ts';

export type { ComputerDependencies } from './computers-types.ts';

const BAD_BODY = {
  enroll: '{capabilities, botIds, access?}',
  access: '{access: "full" | "ask" | "off"}',
  tools: '{tools, expectedRevision}',
  undo: '{id}',
  job: '{requestId, job}',
  cancel: '{}',
  reset: '{engine: "codex" | "claude", workspaceId, confirmed: true}',
  acquire: '{requestId}',
  act: '{jobId, action}',
  release: '{jobId, status?, attestation?}',
  takeover: '{jobId, note?}',
  handback: '{jobId, note?, resume?}',
  dismissTakeover: '{jobId}',
  stop: '{}',
  range: '{cidr, reason, expiresAt} or {remove: true}',
};

export function createComputerApplication(deps: ComputerDependencies) {
  const viewerAssets = createViewerAssetCache();
  async function write<I, O>(
    principal: Principal,
    what: string,
    shape: string,
    schema: Parameters<typeof parseInput<I>>[0],
    input: unknown,
    out: { parse: (value: unknown) => O },
    check: (change: I) => void,
    run: (change: I) => unknown | Promise<unknown>,
  ): Promise<O> {
    const change = parseInput(schema, input, shape);
    await deps.assertPrincipal(principal);
    sessionOnly(principal, what);
    check(change);
    let result: unknown;
    try {
      result = await run(change);
    } catch (error) {
      return runtimeFailure(error);
    }
    await deps.assertPrincipal(principal);
    return out.parse(result);
  }
  const widen = (principal: Principal, workerId: string): void => {
    deps.ownsComputer(principal, workerId);
    deps.effect('authority_increase', undefined, {});
  };
  const jobChat = (principal: Principal, jobId: string): string => {
    const chatId = deps.chatOfJob(jobId);
    if (chatId === null) throw new ApplicationFailure('not_found', 'Job not found.');
    deps.seeChat(principal, chatId);
    return chatId;
  };
  async function openView(principal: Principal, chatId: string): Promise<PersonView> {
    await deps.assertPrincipal(principal);
    sessionOnly(principal, 'see a bot’s computer screen');
    deps.seeChat(principal, chatId);
    const botId = deps.botOfChat(chatId);
    if (!botId) throw new ApplicationFailure('not_found', 'Chat not found.');
    deps.ownsBot(principal, botId);
    try {
      return deps.personView(principal, chatId);
    } catch (error) {
      return runtimeFailure(error);
    }
  }
  return {
    enrollComputer: (principal: Principal, input: unknown) =>
      write(
        principal,
        'pair a computer',
        BAD_BODY.enroll,
        ComputerEnroll,
        input,
        ComputerEnrollment,
        (change) => {
          for (const id of change.botIds) if (id !== '*') deps.seeBot(principal, id);
          deps.effect('authority_increase', undefined, {});
        },
        (change) => deps.enroll(principal, change),
      ),
    async readComputerEnrollment(principal: Principal, enrollmentId: string) {
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'see how a computer’s setup is going');
      const progress = deps.enrollmentProgress(principal, enrollmentId);
      if (!progress) throw new ApplicationFailure('not_found', 'Setup not found.');
      return ComputerEnrollmentProgress.parse(progress);
    },
    checkComputerBoundary: (principal: Principal, workerId: string) =>
      write(
        principal,
        'check a computer’s boundary',
        '{}',
        NoBody,
        {},
        ComputerBoundaryChecked,
        () => deps.ownsComputer(principal, workerId),
        () => deps.checkBoundary(workerId),
      ),
    revokeComputer: (principal: Principal, workerId: string) =>
      write(
        principal,
        'revoke a computer',
        '{}',
        NoBody,
        {},
        ComputerRevoked,
        () => {
          deps.ownsComputer(principal, workerId);
          deps.effect('authority_reduction', undefined, {});
        },
        () => deps.revoke(workerId),
      ),
    setComputerAccess: (principal: Principal, workerId: string, input: unknown) =>
      write(
        principal,
        'change what a computer may run',
        BAD_BODY.access,
        ComputerAccess,
        input,
        ComputerAccessChanged,
        () => widen(principal, workerId),
        (change) => deps.setAccess(principal, workerId, change.access),
      ),
    setComputerTools: (principal: Principal, workerId: string, input: unknown) =>
      write(
        principal,
        'change the tools on a computer',
        BAD_BODY.tools,
        ComputerTools,
        input,
        ComputerToolsChanged,
        () => widen(principal, workerId),
        (change) => deps.setTools(principal, { workerId, ...change }),
      ),
    undoComputerTools: (principal: Principal, workerId: string, input: unknown) =>
      write(
        principal,
        'change the tools on a computer',
        BAD_BODY.undo,
        ComputerToolsUndo,
        input,
        ComputerToolsChanged,
        () => widen(principal, workerId),
        (change) => deps.undoTools(principal, { workerId, ...change }),
      ),
    submitJob: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'run a job on a computer',
        BAD_BODY.job,
        JobSubmit,
        input,
        JobAccepted,
        (change) => {
          deps.seeChat(principal, chatId);
          deps.mayWorkIn(principal, chatId);
          if (change.job.kind === 'connector')
            throw new ApplicationFailure(
              'invalid_input',
              'Google reads run only through a bot’s drive_search or calendar_read.',
            );
          deps.effect('job', undefined, { chatId });
        },
        (change) => deps.submitJob(principal, chatId, change),
      ),
    async cancelJob(principal: Principal, jobId: string, input: unknown) {
      parseInput(NoBody, input, BAD_BODY.cancel);
      await deps.assertPrincipal(principal);
      const chatId = jobChat(principal, jobId);
      requireBot(principal, 'chat', deps.botOfChat(chatId), 'Job');
      deps.effect('cancel', undefined, { chatId });
      let result: unknown;
      try {
        result = deps.cancelJob(jobId);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return JobCancelled.parse(result);
    },
    async readJobEvents(principal: Principal, jobId: string, query: Record<string, string>) {
      const parsed = JobEventsQuery.safeParse(query);
      if (!parsed.success)
        throw new ApplicationFailure('invalid_input', 'Send ?after=<last event id>.');
      await deps.assertPrincipal(principal);
      const chatId = jobChat(principal, jobId);
      requireBot(principal, 'read', deps.botOfChat(chatId), 'Job');
      let events: unknown[];
      try {
        events = deps.jobEvents(jobId, parsed.data.after ?? 0);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return JobEvents.parse({ events });
    },
    resetNativeSession: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'start a fresh native session',
        BAD_BODY.reset,
        NativeSessionReset,
        input,
        NativeSessionResetDone,
        () => {
          deps.seeChat(principal, chatId);
          deps.mayWorkIn(principal, chatId);
          deps.effect('session_reset', undefined, { chatId });
        },
        (change) => deps.resetSession(chatId, change),
      ),
    acquireBotComputer: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'open a bot’s computer',
        BAD_BODY.acquire,
        BotComputerAcquire,
        input,
        BotComputerLease,
        () => {
          deps.seeChat(principal, chatId);
          deps.mayWorkIn(principal, chatId);
          deps.effect('cloud', 'cloud_acquire', { chatId });
        },
        (change) => deps.acquire(principal, chatId, change.requestId),
      ),
    actOnBotComputer: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'use a bot’s computer',
        BAD_BODY.act,
        BotComputerAction,
        input,
        BotComputerActed,
        () => {
          deps.seeChat(principal, chatId);
          deps.mayWorkIn(principal, chatId);
          deps.effect('cloud', 'cloud_action', { chatId });
        },
        (change) => deps.act(principal, chatId, change),
      ),
    releaseBotComputer: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'pause a bot’s computer',
        BAD_BODY.release,
        BotComputerRelease,
        input,
        BotComputerReleased,
        () => deps.seeChat(principal, chatId),
        (change) => deps.release(principal, chatId, change),
      ),
    takeOverBotComputer: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'take over a bot’s computer',
        BAD_BODY.takeover,
        BotComputerTakeover,
        input,
        BotComputerControl,
        () => deps.seeChat(principal, chatId),
        (change) => deps.takeover(principal, chatId, change),
      ),
    handBackBotComputer: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'hand a bot’s computer back',
        BAD_BODY.handback,
        BotComputerHandback,
        input,
        BotComputerControl,
        () => deps.seeChat(principal, chatId),
        (change) => deps.handback(principal, chatId, change),
      ),
    dismissTakeoverBotComputer: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'dismiss a browser takeover prompt',
        BAD_BODY.dismissTakeover,
        BotComputerDismissTakeover,
        input,
        BotComputerTakeoverDismissed,
        () => deps.seeChat(principal, chatId),
        (change) => deps.dismissTakeover(principal, chatId, change),
      ),
    stopBotComputer: (principal: Principal, botId: string, input: unknown) =>
      write(
        principal,
        'pause a bot’s computer',
        BAD_BODY.stop,
        NoBody,
        input,
        BotComputerStopped,
        () => {
          deps.seeBot(principal, botId);
          deps.ownsBot(principal, botId);
          deps.effect('cancel', undefined, { botId });
        },
        () => deps.stopBotComputer(principal, botId),
      ),
    async readBotComputerStill(principal: Principal, botId: string) {
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'see a bot’s computer screen');
      deps.seeBot(principal, botId);
      deps.ownsBot(principal, botId);
      const still = deps.still(botId);
      if (!still)
        throw new ApplicationFailure('not_found', 'This bot’s computer has shown nothing yet.');
      await deps.assertPrincipal(principal);
      return still;
    },
    async readBotComputerActions(
      principal: Principal,
      botId: string,
      query: Record<string, string>,
    ) {
      const parsed = BotComputerActionsQuery.safeParse(query);
      if (!parsed.success) throw new ApplicationFailure('invalid_input', 'Send ?limit=<1 to 100>.');
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'see what a bot did on its computer');
      deps.seeBot(principal, botId);
      deps.ownsBot(principal, botId);
      const rows = deps.actionsOf(botId, parsed.data.limit ?? 20);
      await deps.assertPrincipal(principal);
      return BotComputerActions.parse({ actions: rows });
    },
    openBotComputerView: openView,
    async readBotComputerViewDocument(principal: Principal, chatId: string) {
      const view = await openView(principal, chatId);
      const document = await readViewerDocument(view, viewerAssets);
      await deps.assertPrincipal(principal);
      if (!view.current()) throw viewerUnavailable();
      return document;
    },
    async readBotComputerView(
      principal: Principal,
      chatId: string,
      asset: string,
    ): Promise<ViewAsset> {
      const path = viewAssetPath(asset);
      const view = await openView(principal, chatId);
      if (path === null)
        throw new ApplicationFailure('not_found', 'Not part of the screen viewer.');
      let file: ViewAsset;
      try {
        file = await view.asset(path);
      } catch {
        throw new ApplicationFailure(
          'unavailable',
          'The computer could not send its screen. Try again.',
        );
      }
      await deps.assertPrincipal(principal);
      return file;
    },
    clearBotComputer: (principal: Principal, botId: string, input: unknown) =>
      write(
        principal,
        'clear a bot’s computer files and website sign-ins',
        '{operationId, confirmed: true}',
        BotComputerClear,
        input,
        BotComputerClearReceipt,
        () => {
          deps.seeBot(principal, botId);
          deps.ownsBot(principal, botId);
          deps.effect('authority_reduction', undefined, { botId });
        },
        (change) => deps.clearBotComputer(principal, botId, change.operationId),
      ),
    setBotComputerPrivateRange: (principal: Principal, botId: string, input: unknown) =>
      write(
        principal,
        'change what a bot’s computer reaches',
        BAD_BODY.range,
        PrivateRangeSet,
        input,
        PrivateRangeChanged,
        () => {
          deps.seeBot(principal, botId);
          deps.ownsBot(principal, botId);
          deps.effect('authority_increase', undefined, { botId });
        },
        (change) => deps.setPrivateRange(principal, botId, change),
      ),
  };
}
export type ComputerApplication = ReturnType<typeof createComputerApplication>;
