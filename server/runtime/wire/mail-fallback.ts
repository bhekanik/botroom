import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ApplicationFailure } from '../../access/index.ts';
import {
  isValidMxrStageDir,
  mxrComposePlan,
  mxrReadCommand,
  parseMxrComposeOutput,
  type MailFallbackAccount,
  type MailSendFallback,
} from '../../connectors/index.ts';
import type { StoresStage } from './stores.ts';
import type { ComputersStage } from './computers.ts';

const Email = z.email().transform((value) => value.toLowerCase());

type WorkerList = ReturnType<StoresStage['execution']['workers']>;

export function mxrWorkerAddresses(
  execution: Pick<StoresStage['execution'], 'workers'>,
  account: string,
): string[] {
  const out = new Set<string>();
  for (const worker of execution.workers()) {
    if (worker.account !== account || worker.revoked) continue;
    for (const raw of worker.inventory?.connectors?.mxr?.accounts ?? []) {
      const parsed = Email.safeParse(raw.trim().toLowerCase());
      if (parsed.success) out.add(parsed.data);
    }
  }
  return [...out].sort();
}

function shellAuthKey(
  chatId: string,
  botId: string,
  account: string,
  workerId: string,
  command: string,
): string {
  return [chatId, botId, account, workerId, command].join('\0');
}

function hasGeneralExecution(worker: WorkerList[number]): boolean {
  return (
    worker.generalExecution === true ||
    Boolean(worker.inventory?.capabilities?.includes('exec:general')) ||
    worker.capabilities.includes('exec:general')
  );
}

function workerGrants(
  worker: WorkerList[number],
  owner: string,
  botIds: readonly string[],
): boolean {
  return (
    worker.account === owner &&
    worker.online &&
    !worker.revoked &&
    worker.access !== 'off' &&
    hasGeneralExecution(worker) &&
    botIds.length > 0 &&
    botIds.every((id) => worker.botIds.includes('*') || worker.botIds.includes(id))
  );
}

export function createMailFallback({
  store,
  execution,
  policy,
  connectors,
}: Pick<StoresStage, 'store' | 'execution' | 'policy'> & Pick<ComputersStage, 'connectors'>) {
  const preAuthorized = new Map<string, number>();
  policy.preAuthorizedShell = (job) => {
    if (job.input.kind !== 'shell' || !job.input.workerId || !job.input.command) return false;
    const key = shellAuthKey(
      job.chatId,
      job.botId,
      job.requester ?? 'owner',
      job.input.workerId,
      job.input.command,
    );
    return (preAuthorized.get(key) ?? 0) > 0;
  };
  const withPreAuth = async <T>(key: string, work: () => Promise<T>): Promise<T> => {
    preAuthorized.set(key, (preAuthorized.get(key) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const remaining = (preAuthorized.get(key) ?? 1) - 1;
      if (remaining <= 0) preAuthorized.delete(key);
      else preAuthorized.set(key, remaining);
    }
  };
  const localRead = async (
    route: { workerId: string; account: string },
    messageId: string,
    context: { botIds: string[]; chatId: string; taskId: string },
  ): Promise<{ output?: string; problem?: unknown }> => {
    const allWorkers = execution.workers();
    const direct = allWorkers.find((item) => item.id === route.workerId);
    const emailLower = route.account.trim().toLowerCase();
    const worker =
      direct && workerGrants(direct, direct.account, context.botIds)
        ? direct
        : allWorkers
            .filter(
              (item) =>
                (!direct || item.account === direct.account) &&
                workerGrants(item, item.account, context.botIds) &&
                (item.inventory?.connectors?.mxr?.accounts ?? []).some(
                  (account) => account.trim().toLowerCase() === emailLower,
                ),
            )
            .sort((a, b) => a.id.localeCompare(b.id))[0];
    if (!worker) return { problem: { status: 'not_available' } };
    const chat = store.chat(context.chatId);
    const botId = context.botIds.at(-1)!;
    const command = mxrReadCommand(route.account, messageId);
    const run = store.run(chat.id);
    const trust = execution.trustOfRoot?.(run?.rootRunId) ?? {};
    const job = execution.submit(
      {
        kind: 'shell',
        workerId: worker.id,
        command,
        intent: 'Read email via mxr',
        timeoutMs: 35_000,
      },
      {
        botId,
        chatId: chat.id,
        requestId: `mail-read-${createHash('sha256')
          .update(JSON.stringify([context.taskId, route.account, messageId]))
          .digest('hex')}`,
        authorizingBotIds: context.botIds,
        deadline: Date.now() + 40_000,
        account: worker.account,
        ...trust,
      },
    );
    const done = await execution.wait(job.id, 35_000);
    const result = done?.result && 'output' in done.result ? done.result : null;
    if (done?.status === 'completed' && result && result.exitCode === 0 && !result.truncated) {
      return { output: result.output };
    }
    return { problem: { status: done?.status ?? 'failed', jobId: job.id } };
  };
  const mailSendFallback: MailSendFallback = {
    accounts: (owner, context) => {
      const byEmail = new Map<string, MailFallbackAccount>();
      const eligible = execution
        .workers()
        .filter((worker) => workerGrants(worker, owner, context.botIds))
        .sort((a, b) => a.id.localeCompare(b.id));
      for (const worker of eligible) {
        for (const raw of worker.inventory?.connectors?.mxr?.accounts ?? []) {
          const parsed = Email.safeParse(raw.trim().toLowerCase());
          if (!parsed.success || byEmail.has(parsed.data)) continue;
          byEmail.set(parsed.data, {
            email: parsed.data,
            label: parsed.data,
            workerId: worker.id,
            computer: worker.name,
          });
        }
      }
      return [...byEmail.values()].sort((a, b) => a.email.localeCompare(b.email));
    },
    send: async (owner, target, change, context, { cardId, draft, inlineImages }) => {
      const worker = execution.workers().find((item) => item.id === target.workerId);
      if (!worker || !workerGrants(worker, owner, context.botIds)) {
        throw new ApplicationFailure(
          'operation_denied',
          `Computer ${target.computer} is offline or unavailable for mxr.`,
          'not_accepted',
          'tool_failed',
        );
      }
      const plan = mxrComposePlan({
        account: target.email,
        to: change.to as string[],
        cc: change.cc as string[] | undefined,
        bcc: change.bcc as string[] | undefined,
        subject: String(change.subject ?? ''),
        body: String(change.body ?? ''),
        isHtml: Boolean(change.isHtml),
        draft,
        inlineImages,
      });
      const botId = context.botIds.at(-1)!;
      const trust = execution.trustOfRoot?.(context.rootRunId) ?? {};
      const runShell = async (
        command: string,
        intent: string,
        requestKey: string,
        timeoutMs = 45_000,
      ) => {
        const key = shellAuthKey(context.chatId, botId, owner, target.workerId, command);
        const done = await withPreAuth(key, async () => {
          const job = execution.submit(
            {
              kind: 'shell',
              workerId: target.workerId,
              command,
              intent,
              timeoutMs,
            },
            {
              botId,
              chatId: context.chatId,
              requestId: requestKey,
              authorizingBotIds: context.botIds,
              deadline: Date.now() + timeoutMs + 5_000,
              account: owner,
              ...trust,
            },
          );
          return execution.wait(job.id, Math.max(15_000, timeoutMs - 5_000));
        });
        return done;
      };
      const baseRequestHash = createHash('sha256')
        .update(JSON.stringify([cardId, target.workerId, target.email]))
        .digest('hex');
      const runFinalSend = async (command: string) => {
        const done = await runShell(
          command,
          draft ? 'Save email draft via mxr' : 'Send email via mxr',
          `mail-write-${baseRequestHash}`,
        );
        if (!done || !['completed', 'failed', 'cancelled', 'needs_review'].includes(done.status)) {
          throw new ApplicationFailure(
            'operation_denied',
            'Timed out waiting for mxr on your computer.',
            'not_accepted',
            'outcome_unknown',
          );
        }
        const result = done.result && 'output' in done.result ? done.result : null;
        if (done.status !== 'completed' || !result || result.exitCode !== 0) {
          const detail = (result?.error || done.result?.error || result?.output || '')
            .trim()
            .slice(0, 240);
          throw new ApplicationFailure(
            'operation_denied',
            detail ? `mxr refused this email: ${detail}` : 'mxr could not send this email.',
            'not_accepted',
            'tool_failed',
          );
        }
        return parseMxrComposeOutput(result.output);
      };
      if (plan.mode === 'single') {
        return runFinalSend(plan.command);
      }
      const mkDone = await runShell(
        plan.mkdtempCommand,
        'Prepare temporary folder for inline email images',
        `mail-stage-dir-${baseRequestHash}`,
        20_000,
      );
      const mkResult = mkDone?.result && 'output' in mkDone.result ? mkDone.result : null;
      const tmpDir = mkResult?.output?.trim() ?? '';
      if (
        mkDone?.status !== 'completed' ||
        mkResult?.exitCode !== 0 ||
        !isValidMxrStageDir(tmpDir)
      ) {
        throw new ApplicationFailure(
          'operation_denied',
          'Could not stage inline email images on your computer.',
          'not_accepted',
          'tool_failed',
        );
      }
      let stagedOk = false;
      try {
        const chunks = plan.stageChunks(tmpDir);
        for (let i = 0; i < chunks.length; i++) {
          const chunkDone = await runShell(
            chunks[i]!,
            'Stage inline email image data',
            `mail-stage-chunk-${baseRequestHash}-${i}`,
            20_000,
          );
          const chunkRes =
            chunkDone?.result && 'output' in chunkDone.result ? chunkDone.result : null;
          if (chunkDone?.status !== 'completed' || chunkRes?.exitCode !== 0) {
            throw new ApplicationFailure(
              'operation_denied',
              'Could not finish staging inline email images on your computer.',
              'not_accepted',
              'tool_failed',
            );
          }
        }
        stagedOk = true;
      } finally {
        if (!stagedOk) {
          await runShell(
            plan.cleanupCommand(tmpDir),
            'Clean up staged email images',
            `mail-stage-clean-${baseRequestHash}`,
            15_000,
          ).catch(() => {});
        }
      }
      return runFinalSend(plan.sendCommand(tmpDir));
    },
  };
  const localSearch = async (
    route: { workerId: string; account: string },
    query: string,
    context: { botIds: string[]; chatId: string; taskId: string },
  ) => {
    const worker = execution.workers().find((item) => item.id === route.workerId);
    if (!worker) return { problem: { status: 'not_available' } };
    const chat = store.chat(context.chatId);
    const bot = store.bot(context.botIds.at(-1)!);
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
  };
  return { localSearch, localRead, mailSendFallback };
}
