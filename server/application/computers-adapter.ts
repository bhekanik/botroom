import { createComputerApplication } from './computers.ts';
import type { ComputerDependencies } from './computers.ts';
import { createGuards, denied } from './application-guards.ts';
import type { GuardPrivacy, GuardRuntime } from './application-guards.ts';
import { actionView } from '../computers/index.ts';
import type { Cloud, ComputerTools } from '../computers/index.ts';
import type { Execution, JobRequest } from '../execution/index.ts';
import { CLEAN_LABEL } from '../trust/index.ts';

type ComputerRuntime = GuardRuntime & {
  execution: Pick<
    Execution,
    | 'access'
    | 'job'
    | 'createEnrollment'
    | 'enrollments'
    | 'checkBoundary'
    | 'revoke'
    | 'setAccess'
    | 'submit'
    | 'cancel'
    | 'events'
    | 'resetSession'
  >;
  connections?: { inspect(): { workerOrigin: string } } | null;
  computerTools: Pick<ComputerTools, 'set' | 'undo'>;
  cloud: Pick<
    Cloud,
    | 'acquire'
    | 'act'
    | 'release'
    | 'stopBot'
    | 'stillFor'
    | 'actionsOfBot'
    | 'clearHomes'
    | 'setPrivateRange'
    | 'personView'
    | 'takeover'
    | 'handback'
    | 'dismissTakeover'
  >;
};

export function createComputerApplications({
  runtime,
  privacy,
  assertPrincipal,
}: {
  runtime: ComputerRuntime;
  privacy: GuardPrivacy;
  assertPrincipal: ComputerDependencies['assertPrincipal'];
}) {
  const guards = createGuards({ runtime, privacy });
  const { lineage } = guards;
  const owner = (workerId: string) => runtime.execution.access.account(workerId);

  return createComputerApplication({
    assertPrincipal,
    seeChat: (principal, chatId) => {
      guards.chatOf(principal, chatId);
    },
    seeBot: guards.seeBot,
    mayWorkIn: guards.sendIn,
    botOfChat: guards.botOfChat,
    chatOfJob: (jobId) => runtime.execution.job(jobId)?.chatId ?? null,
    ownsComputer: (principal, workerId) => {
      if (owner(workerId) !== principal.account)
        throw denied('Only the account that added this computer can change it.');
    },
    ownsBot: guards.ownBot,
    effect: (action, resource, { chatId, botId }) =>
      guards.effect(
        action,
        resource,
        chatId ? lineage(runtime.store.chat(chatId)) : [botId ?? 'owner'],
      ),
    enroll: (principal, input) => {
      const enrolment = runtime.execution.createEnrollment({
        ...input,
        account: principal.account,
      });
      return { ...enrolment, server: runtime.connections?.inspect().workerOrigin };
    },
    enrollmentProgress: (principal, enrollmentId) =>
      runtime.execution.enrollments.read(enrollmentId, principal.account),
    checkBoundary: (workerId) => runtime.execution.checkBoundary(workerId),
    revoke: (workerId) => runtime.execution.revoke(workerId),
    setAccess: (principal, workerId, access) =>
      runtime.execution.setAccess(workerId, access, principal.account),
    setTools: (principal, input) => runtime.computerTools.set(principal.account, input),
    undoTools: (principal, input) => runtime.computerTools.undo(principal.account, input),
    submitJob: (principal, chatId, { requestId, job }) => {
      const chat = runtime.store.chat(chatId);
      return runtime.execution.submit(job as JobRequest, {
        chatId: chat.id,
        botId: chat.botId,
        requestId,
        authorizingBotIds: lineage(chat),
        account: principal.account,
        labels: CLEAN_LABEL,
        untrusted: false,
        unattended: false,
        direct: true,
      });
    },
    cancelJob: (jobId) => runtime.execution.cancel(jobId),
    jobEvents: (jobId, after) => runtime.execution.events(jobId, after),
    resetSession: (chatId, input) => runtime.execution.resetSession({ chatId, ...input }),
    acquire: (principal, chatId, requestId) =>
      runtime.cloud.acquire({ chatId, requestId, owner: true, account: principal.account }),
    act: (principal, chatId, { jobId, action }) =>
      runtime.cloud.act({ chatId, jobId, action, owner: true, account: principal.account }),
    release: (principal, chatId, input) =>
      runtime.cloud.release({ chatId, ...input, owner: true, account: principal.account }),
    takeover: (principal, chatId, input) =>
      runtime.cloud.takeover({ chatId, ...input, account: principal.account }),
    handback: (principal, chatId, input) =>
      runtime.cloud.handback({ chatId, ...input, account: principal.account }),
    dismissTakeover: (principal, chatId, input) =>
      runtime.cloud.dismissTakeover({ chatId, ...input, account: principal.account }),
    stopBotComputer: (principal, botId) =>
      runtime.cloud.stopBot({ botId, account: principal.account }),
    still: (botId) => runtime.cloud.stillFor(botId),
    actionsOf: (botId, limit) => runtime.cloud.actionsOfBot(botId, limit).map(actionView),
    personView: (principal, chatId) =>
      runtime.cloud.personView({ chatId, account: principal.account }),
    clearBotComputer: (principal, botId, operationId) =>
      runtime.cloud.clearHomes({ botId, account: principal.account, operationId }),
    setPrivateRange: (principal, botId, input) =>
      runtime.cloud.setPrivateRange({ botId, ...input, account: principal.account } as Parameters<
        Cloud['setPrivateRange']
      >[0]),
  });
}
