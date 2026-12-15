import { AssistantEntry, configure } from '@earendil-works/pi-durable';
import { MAX_PARALLEL_TEAMMATES, teammateSlotKey } from './bounded-helpers.ts';
import { DELEGATION_REFUSALS, childRefusal } from '../conversation/index.ts';
import { classifyModelFailure } from '../models/index.ts';
import { KeyedLock } from '../store/index.ts';
import { teammateRequest } from '../trust/index.ts';
import { toolEffect } from '../policy/index.ts';
import { ledgerTools } from './ledger-tools.ts';
import {
  TEAMMATE_BETWEEN_STEPS,
  TEAMMATE_FINISHED,
  TEAMMATE_QUEUED,
  teammateSteer,
  teammateSteerRequestId,
} from './teammate-steering.ts';
import { helperTools } from './helper-tools.ts';
import { scheduleTools } from './schedule-tools.ts';
import { callTools } from './call-tools.ts';
import { standingTools } from './arrivals/standing-tools.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { EntryId, TaskId } from '@earendil-works/pi-durable';
import type { BotRow, ChatRow } from '../store/index.ts';
import type { ModelChoice, SettledTurn, WorkToolOptions } from './work-tool-contracts.ts';

type DelegatedMessage = AssistantMessage;
const INLINE_SYNTHESIS_BUFFER_MS = 45_000;
const INLINE_MAX_CHILD_MS = 240_000;

export function inlineChildDeadline(parentDeadline: number, now = Date.now()): number {
  const remaining = parentDeadline - now;
  if (remaining <= 1_000) return parentDeadline;
  const buffer = Math.min(INLINE_SYNTHESIS_BUFFER_MS, Math.floor(remaining * 0.2));
  return Math.min(parentDeadline - buffer, now + INLINE_MAX_CHILD_MS);
}
type Rescue =
  | { rescued: false; message: string }
  | {
      rescued: true;
      notice: string;
      reason: unknown;
      failedModel: { provider: unknown; id: unknown; name: string };
      retriedOn: ModelChoice;
    };

export function workTools<Tool extends object>(options: WorkToolOptions<Tool>) {
  const { tool, Type, deps } = options;
  const {
    accountOf,
    store,
    attenuateFor,
    stopEpochs,
    submit,
    policy,
    privacy,
    monitor,
    conversation,
    botNames,
    delegatedRuns,
    delegatedModels,
    modelFallback,
    modelName,
    currentModel,
    requestableModel,
    personRequested,
  } = deps;
  const delegationLocks = new KeyedLock();
  const delegatedChatCreation = new KeyedLock();
  const teammateSlots = new KeyedLock(MAX_PARALLEL_TEAMMATES);
  async function delegatedFailure(childId: string) {
    const last = (await monitor(childId)).entries
      .flatMap((e) => e.model || [])
      .findLast((m) => m.role === 'assistant') as DelegatedMessage | undefined;
    const message = last?.stopReason === 'error' ? last : null;
    const run = store.latestRun(childId);
    const receipt = run
      ? (store.db
          .prepare('SELECT provider, model FROM input_receipts WHERE runId=?')
          .get(run.id) as { provider: string; model: string } | undefined)
      : null;
    const found = classifyModelFailure(message);
    return {
      message,
      found,
      reason: found.reason,
      tried: [
        ...(run ? modelFallback.attempts(run.id).filter((a) => a.failure !== 'attempt_limit') : []),
        ...(receipt ? [receipt] : []),
      ],
    };
  }
  async function rescueDelegation({
    chat,
    child,
    target,
    settled,
  }: {
    chat: ChatRow;
    child: string;
    target: BotRow;
    settled: SettledTurn;
  }): Promise<Rescue> {
    const plain = `Delegated work ${settled.status}: ${settled.reason || ''}`;
    const failure = await delegatedFailure(child);
    if (!failure.message || !failure.found.nextModel || !store.run(chat.id))
      return { rescued: false, message: plain };
    const account = accountOf(chat);
    const lead = `${target.name}’s model failed (${failure.reason})`;
    const mine = currentModel(chat);
    if (failure.tried.some((ref) => ref.provider === mine.provider && ref.model === mine.id)) {
      return {
        rescued: false,
        message: `${plain}\n${lead}, and ${mine.name} is the model you run on, so a retry would fail the same way. Tell the user.`,
      };
    }
    let found;
    try {
      found = await requestableModel(
        chat,
        { provider: mine.provider, id: mine.id },
        { paid: personRequested(chat) },
      );
    } catch (error) {
      return {
        rescued: false,
        message: `${plain}\n${lead}. Botroom did not retry it on ${mine.name}: ${(error as Error).message} Tell the user.`,
      };
    }
    const failedModel = {
      provider: failure.message.provider,
      id: failure.message.model,
      name: modelName(account, {
        provider: failure.message.provider,
        model: failure.message.model,
      }),
    };
    const notice = `${lead} · retried on ${found.name}`;
    return {
      rescued: true,
      notice,
      reason: failure.reason,
      failedModel,
      retriedOn: { provider: found.provider, id: found.id, name: found.name },
    };
  }

  return {
    ledger: ledgerTools(options),
    helpers: helperTools(options),
    delegation: [
      tool(
        'message_bot',
        `Ask another bot by id or name. Use mode background for multi-bot audits, backlogs, or substantial work under a direct private person request: it returns now, the teammate gets its own slices, and one result arrives under this same request. Continue independent work or wait, without polling or repeating the task. Do not claim completion while its result is outstanding. If the person changes or adds to the request while that teammate still works on a background task, send the change to the same teammate with message_bot: it reaches the task at its next step and gives it no new authority. Use inline (the default) only for a quick question or single bounded lookup that waits here. Teammate context is reused. In inline mode, optional model {provider, id} selects one task's model from list_models, and a fixable model failure retries once on your own model without changing the teammate's default. Background mode uses the teammate's own model and does not accept a model override. Several teammates can work in parallel, ${MAX_PARALLEL_TEAMMATES} at a time with the rest queued.`,
        Type.Object({
          bot: Type.String(),
          message: Type.String({ minLength: 1, maxLength: 16000 }),
          mode: Type.Optional(
            Type.Union([Type.Literal('inline'), Type.Literal('background')], {
              description:
                'inline (default) waits for a quick question. background admits substantial work with its own slices and returns now. Only for a direct private person request. Its result arrives once by itself.',
            }),
          ),
          model: Type.Optional(
            Type.Object(
              {
                provider: Type.String({ minLength: 1, maxLength: 100 }),
                id: Type.String({ minLength: 1, maxLength: 200 }),
              },
              { additionalProperties: false },
            ),
          ),
        }),
        (args, api, context, chat, sender, capture) =>
          delegationLocks.run(`${chat.id}\u0000${args.bot}`, () =>
            teammateSlots.run(teammateSlotKey(chat), async () => {
              if (
                store.run(chat.id)?.id !== capture.run.id ||
                (stopEpochs.get(chat.id) || 0) !== capture.stopEpoch
              )
                throw new Error(
                  'This request stopped while the message waited its turn. Nothing was sent.',
                );
              const target = store.bot(args.bot);
              const refusal = childRefusal(chat, target.id);
              if (refusal) throw new Error(DELEGATION_REFUSALS[refusal]);
              const busy = delegatedRuns.busyTask(
                chat.id,
                target.id,
                `delegate-task-${api.taskId}`,
              );
              if (busy) {
                const account = accountOf(chat);
                if (busy.status === 'completed' || busy.status === 'failed')
                  throw new Error(TEAMMATE_FINISHED);
                if (busy.status !== 'running' || !busy.childChatId)
                  throw new Error(TEAMMATE_QUEUED);
                if (
                  !delegatedRuns.steerable(busy.childChatId, account) ||
                  !store.run(busy.childChatId)
                )
                  throw new Error(TEAMMATE_BETWEEN_STEPS);
                await submit(
                  busy.childChatId,
                  teammateSteer(sender.name, args.message),
                  teammateSteerRequestId(capture.run.id, busy, args.message),
                  null,
                  { source: 'teammate', account, labelsOf: capture.run.rootRunId },
                );
                return {
                  status: 'passed_on',
                  delegatedTaskId: busy.requestId,
                  bot: target.name,
                  notice:
                    'The teammate reads the change at its next step. Its result still returns by itself under this request; do not repeat its work.',
                };
              }
              if (args.mode === 'background') {
                const account = accountOf(chat),
                  scope = deps.contextScope(chat.id);
                const origin = store.db
                  .prepare('SELECT source,words FROM run_origins WHERE runId=?')
                  .get(capture.run.rootRunId);
                if (
                  chat.parentId ||
                  origin?.source !== 'owner' ||
                  origin.words !== 'person' ||
                  deps.privateOwner(chat.id) !== account ||
                  !privacy.ownsBot(account, target.id) ||
                  !scope ||
                  args.model
                )
                  throw new Error(
                    'Background teammate work requires a direct private person request, a teammate you own, and its own model. Use inline for this context.',
                  );
                const authority = attenuateFor(chat, capture.run, account, {
                  kind: 'teammate',
                  childBotId: target.id,
                });
                const task = delegatedRuns.openTask({
                  rootRunId: capture.run.rootRunId,
                  parentRunId: capture.run.id,
                  parentChatId: chat.id,
                  targetBotId: target.id,
                  requestId: `delegate-task-${api.taskId}`,
                  authority,
                  requester: account,
                  scope,
                  stopEpoch: capture.stopEpoch,
                  goal: args.message,
                });
                return {
                  status: task.status === 'pending' ? 'queued' : task.status,
                  delegatedTaskId: task.requestId,
                  bot: target.name,
                  notice:
                    'The teammate task is recorded. It starts in the background when its slot is free and gets its own slices. Its result returns once under this request. Continue independent work or record wait. Do not poll, repeat this task, or say the request is done before its result arrives.',
                };
              }
              const askedModel = args.model
                ? await requestableModel(chat, args.model, { paid: personRequested(chat) })
                : null;
              const model = askedModel
                ? { provider: askedModel.provider, modelId: askedModel.id }
                : { provider: target.provider, modelId: target.model };
              const childRequest = `delegate-${api.taskId}`;
              const authority = attenuateFor(chat, capture.run, accountOf(chat), {
                kind: 'teammate',
                childBotId: target.id,
              });
              delegatedRuns.reserve({
                rootRunId: capture.run.rootRunId,
                parentRunId: capture.run.id,
                parentChatId: chat.id,
                targetBotId: target.id,
                requestId: childRequest,
                authority,
                capacity: true,
              });
              let asking = false;
              try {
                const child = await delegatedChatCreation.run(chat.rootId, async () => {
                  const reused = store.delegatedChat(chat.id, target.id);
                  if (reused) return reused.id;
                  const id = await api.commit(async (tx) => {
                    const existing = (
                      await tx.scanConversations(
                        { ownerTaskId: api.taskId as unknown as TaskId },
                        1,
                      )
                    ).items[0];
                    if (existing) return existing.id as unknown as string;
                    const created = await tx.createConversation({
                      ownership: { kind: 'task', taskId: api.taskId as unknown as TaskId },
                    });
                    await configure(tx, created.id, { model, thinkingLevel: 'medium' });
                    return created.id as unknown as string;
                  }, context);
                  store.addChat(
                    id,
                    target.id,
                    `From ${sender.name}: ${args.message.slice(0, 90)}`,
                    chat.id,
                  );
                  return id;
                });
                delegatedRuns.attach(childRequest, child);
                const permission = policy.decide(toolEffect('message_bot', args), [
                  ...chat.lineage,
                  sender.id,
                ]);
                if (permission.decision !== 'allow' || !store.run(chat.id))
                  throw new Error(
                    'Delegation authority changed or original run stopped before dispatch.',
                  );
                const rootRunId = store.run(chat.id)!.rootRunId;
                if (askedModel)
                  delegatedModels.set(
                    child,
                    { provider: askedModel.provider, model: askedModel.id },
                    { rootRunId, senderBotId: sender.id },
                  );
                else delegatedModels.clear(child);
                const asked = askedModel
                  ? `\n\n${sender.name} asked to use ${askedModel.name} (${askedModel.provider}/${askedModel.id}) for this task.`
                  : '';
                const body = (extra: string) =>
                  `Request from bot ${sender.name}:\n${teammateRequest(sender.name, `${args.message}${extra}`)}\n\nReturn the result here. The caller receives your reply automatically.`;
                let childDeadline = store.run(chat.id)?.deadline ?? Date.now();
                const dispatch = async (requestId: string, extra: string) => {
                  const parent = store.run(chat.id);
                  if (!parent)
                    throw new Error(
                      'Delegation authority changed or original run stopped before dispatch.',
                    );
                  childDeadline = inlineChildDeadline(parent.deadline);
                  try {
                    return await (
                      await submit(child, body(extra), requestId, {
                        ...parent,
                        deadline: childDeadline,
                      })
                    ).wait(context);
                  } catch (error) {
                    if (/already working/.test((error as Error)?.message))
                      throw new Error(
                        `${target.name} is still working on your earlier message in this conversation. Wait for its reply before sending another, or put everything in one message.`,
                      );
                    throw error;
                  }
                };
                asking = true;
                let settled = await dispatch(childRequest, asked);
                let rescue = null;
                if (settled.status !== 'done') {
                  const outcome = await rescueDelegation({ chat, child, target, settled });
                  if (!outcome.rescued) {
                    const timedOut =
                      !context.abortSignal?.aborted &&
                      childDeadline <= Date.now() + 500 &&
                      store.run(chat.id)?.id === capture.run.id;
                    if (timedOut) {
                      const partial = (await monitor(child)).entries
                        .flatMap((entry) => entry.model || [])
                        .filter(
                          (message): message is { role: string; content?: unknown } =>
                            message.role === 'assistant',
                        )
                        .flatMap((message) =>
                          Array.isArray(message.content) ? message.content : [],
                        )
                        .filter(
                          (part): part is { type: 'text'; text: string } =>
                            part?.type === 'text' && typeof part.text === 'string',
                        )
                        .map((part) => part.text.trim())
                        .filter(Boolean)
                        .at(-1);
                      delegatedRuns.finish(childRequest, 'failed');
                      return {
                        bot: target.name,
                        chatId: child,
                        status: 'timed_out',
                        reply:
                          partial ||
                          `${target.name} did not finish within the inline time budget before the parent turn needed to reply.`,
                        note: `${target.name} timed out before finishing. Report all completed teammate results now, state clearly that ${target.name} timed out before verification finished, and use mode "background" if heavy follow-up work remains.`,
                        modelAttempts: modelFallback
                          .attempts(store.latestRun(child)?.id)
                          .map(({ at: _at, ...row }) => row),
                      };
                    }
                    throw new Error(outcome.message);
                  }
                  store.log(chat.id, 'model', outcome.notice);
                  delegatedModels.set(
                    child,
                    { provider: outcome.retriedOn.provider, model: outcome.retriedOn.id },
                    { rootRunId, senderBotId: sender.id },
                  );
                  settled = await dispatch(
                    `delegate-${api.taskId}-rescue`,
                    `\n\n${outcome.notice}.`,
                  );
                  if (settled.status !== 'done') {
                    const again = await delegatedFailure(child);
                    throw new Error(
                      `Delegated work failed: ${outcome.notice}, and that failed too (${again.reason}). Tell the user what happened.`,
                    );
                  }
                  rescue = {
                    failedModel: outcome.failedModel,
                    reason: outcome.reason,
                    retriedOn: outcome.retriedOn,
                    notice: outcome.notice,
                    advice: `${target.name}’s own model is failing. For its next tasks pass your own model with message_bot's model option, or tell the user.`,
                  };
                }
                const c = await conversation(child);
                const entry = await c.commit(
                  (tx) => tx.entry(AssistantEntry, settled.answer as EntryId),
                  context,
                );
                const answer = (
                  entry as
                    | { model?: { content?: { type?: string; text?: string }[] | null }[] }
                    | undefined
                )?.model
                  ?.flatMap((m) => m.content || [])
                  .filter((p) => p.type === 'text')
                  .map((p) => p.text)
                  .join('\n');
                const final = entry?.model?.findLast((m) => m.role === 'assistant');
                const answeredBy =
                  final?.provider && final?.model
                    ? {
                        provider: final.provider,
                        id: final.model,
                        name: modelName(accountOf(chat), {
                          provider: final.provider,
                          model: final.model,
                        }),
                      }
                    : null;
                const note = botNames.renamedNote(
                  (args as typeof args & { requested?: unknown }).requested,
                  target,
                );
                delegatedRuns.finish(childRequest, 'completed');
                return {
                  bot: target.name,
                  chatId: child,
                  reply: answer || 'No text reply.',
                  ...(note ? { note } : {}),
                  ...(askedModel
                    ? {
                        requestedModel: {
                          provider: askedModel.provider,
                          id: askedModel.id,
                          name: askedModel.name,
                        },
                      }
                    : {}),
                  ...(answeredBy ? { answeredBy } : {}),
                  ...(rescue ? { rescue } : {}),
                  modelAttempts: modelFallback
                    .attempts(store.latestRun(child)?.id)
                    .map(({ at: _at, ...row }) => row),
                };
              } catch (error) {
                if (asking) delegatedRuns.finish(childRequest, 'failed');
                else delegatedRuns.release(childRequest);
                throw error;
              }
            }),
          ),
        true,
      ),
    ],
    schedules: scheduleTools(options),
    calls: callTools(options),
    standing: standingTools(options),
  };
}
