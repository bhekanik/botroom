import { createHash } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { ApplicationFailure } from '../../access/index.ts';
import { isCustomProvider } from '../../vault/index.ts';
import { notifyAdmission } from './native-admission.ts';
import { doneWhenOf } from './done-check.ts';
import type { MessageQuoteValue } from '../../../contracts/index.ts';
import type { RunRow } from '../../store/index.ts';
import type { AcceptedInput } from '../attachment-rows.ts';
import type { AdmissionNotification } from './native-admission.ts';
import type { AcceptedSubmission, ParentRun, PiContext } from './pi-turn.ts';
import type {
  AdmissionDeps,
  GroupDelivery,
  ScheduledTask,
  SelectedModel,
  TurnConversation,
  Words,
} from './admission-types.ts';

export function createSteeringAdmission<
  Scheduled extends ScheduledTask,
  Delivery extends GroupDelivery,
>(deps: AdmissionDeps<Scheduled, Delivery>) {
  const {
    store,
    stopEpochs,
    contextScope,
    privateOwner,
    privacy,
    groups,
    policy,
    attachments,
    beforeAdmission,
    requesters,
    customProviders,
    guardedModels,
    messageReplies,
    doneWhen,
    record,
    preparations,
    closingRuns,
    steering,
    piStorage,
    live,
  } = deps;
  const helperChat = (id: string) => store.thread(id)?.kind === 'helper';
  const teammateChat = (id: string) => !helperChat(id) && !!store.chat(id).parentId;
  const resumesHelper = (id: string, requestId: string) =>
    requestId.startsWith('helper-answer-') && !store.run(id);
  const steersChild = (id: string, source: string, requestId: string) =>
    !!store.latestRun(id) &&
    ((source === 'helper' && helperChat(id) && !resumesHelper(id, requestId)) ||
      (source === 'teammate' && teammateChat(id)));
  const childLabel = (id: string) => (helperChat(id) ? 'helper' : 'teammate');
  function assertChildSteering(run: RunRow, account: string, epoch: number) {
    const current = store.run(run.chatId);
    const live = helperChat(run.chatId)
      ? deps.helpers.steerable(run.chatId, account)
      : !!deps.delegatedRuns?.steerable(run.chatId, account);
    if (
      !current ||
      current.id !== run.id ||
      current.status !== 'running' ||
      current.deadline <= Date.now() ||
      closingRuns.has(run.id) ||
      !live ||
      (stopEpochs.get(run.chatId) ?? 0) !== epoch
    ) {
      throw new Error(
        `The ${childLabel(run.chatId)} has finished or stopped. Nothing was sent to it.`,
      );
    }
  }
  function assertSteering(run: RunRow, account: string, scope: unknown, epoch: number) {
    const chat = store.chat(run.chatId),
      current = store.run(chat.id);
    if (
      !current ||
      current.id !== run.id ||
      current.rootRunId !== run.rootRunId ||
      current.deadline !== run.deadline ||
      current.status !== 'running' ||
      current.deadline <= Date.now() ||
      chat.parentId ||
      groups.backingChats().has(chat.id) ||
      deps.originOf(run.rootRunId) !== 'owner' ||
      closingRuns.has(run.id) ||
      (
        store.db
          .prepare('SELECT account FROM run_requesters WHERE rootRunId=?')
          .get(run.rootRunId) as { account: string } | undefined
      )?.account !== account ||
      !privacy.canSeeChat(account, chat.id) ||
      contextScope(chat.id) !== scope ||
      (stopEpochs.get(chat.id) ?? 0) !== epoch
    ) {
      throw new Error('Original request stopped, expired or changed. Message was not queued.');
    }
  }
  async function replaySteering(
    id: string,
    content: string,
    receipt: Extract<AcceptedInput, { kind: 'botroom.steer' }>,
    account: string,
    source: string,
    parentRun: ParentRun | null,
    attachmentIds: string[],
    chosenModel: SelectedModel | null,
    retryOf: string | null,
  ): Promise<AcceptedSubmission> {
    if (
      source !== (helperChat(id) ? 'helper' : teammateChat(id) ? 'teammate' : 'owner') ||
      parentRun ||
      (source !== 'owner' && attachmentIds.length) ||
      JSON.stringify(attachmentIds) !== receipt.fileIds ||
      chosenModel ||
      retryOf ||
      receipt.account !== account ||
      receipt.inputHash !== createHash('sha256').update(content).digest('hex') ||
      receipt.scope !== contextScope(id) ||
      !privacy.canSeeChat(account, id)
    )
      throw new Error('A steering replay changed its input or scope.');
    const pending = steering.get(receipt.runId)?.get(receipt.requestId);
    if (pending) return pending;
    const epoch = stopEpochs.get(id) ?? 0;
    const record = await piStorage.submissionByRequest(id, receipt.piRequestId, ctx);
    if (
      (stopEpochs.get(id) ?? 0) !== epoch ||
      receipt.scope !== contextScope(id) ||
      !privacy.canSeeChat(account, id)
    )
      throw new Error('Steering replay access changed.');
    if (!record)
      throw new Error(
        'The accepted message did not reach the conversation. It will not be sent again automatically.',
      );
    const submission = await deps.harness.submission(record.id, ctx);
    if (
      (stopEpochs.get(id) ?? 0) !== epoch ||
      receipt.scope !== contextScope(id) ||
      !privacy.canSeeChat(account, id)
    )
      throw new Error('Steering replay access changed.');
    return {
      id: submission.id,
      steered: true,
      wait: (context?: PiContext) => submission.wait(context!),
    };
  }
  async function steerRun(
    id: string,
    content: string,
    requestId: string,
    c: TurnConversation,
    {
      account,
      source,
      words,
      parentRun,
      attachmentIds,
      chosenModel,
      retryOf,
      epoch,
      onAdmitted = null,
      reply = null,
      labelsOf = null,
    }: {
      account: string;
      source: string;
      words: Words;
      parentRun: ParentRun | null;
      attachmentIds: string[];
      chosenModel: SelectedModel | null;
      retryOf: string | null;
      epoch: number;
      onAdmitted?: AdmissionNotification | null;
      reply?: MessageQuoteValue | null;
      labelsOf?: string | null;
    },
  ): Promise<AcceptedSubmission> {
    if (source === 'helper' || source === 'teammate') {
      if (parentRun || chosenModel || retryOf || attachmentIds.length)
        throw new Error(`A ${source} accepts only a text steer while it works.`);
      return steerChild(id, content, requestId, c, { account, epoch, labelsOf });
    }
    if (source === 'owner' && store.chat(id).parentId)
      throw new ApplicationFailure(
        'invalid_input',
        'This chat is still working for another bot, so your message was not sent. Wait for it to finish, or press Stop, then send it again.',
      );
    if (
      source !== 'owner' ||
      (words === 'person') !== deps.ownWords(store.run(id)?.rootRunId) ||
      parentRun ||
      chosenModel ||
      retryOf
    )
      throw new Error(
        'This chat is working. Send a message to guide it, or wait before changing its model.',
      );
    const run = store.run(id),
      scope = contextScope(id);
    if (!run)
      throw new Error('The original request is no longer running. Send your message again.');
    const validateAttachments = () => {
      if (!attachmentIds.length) return;
      const original = store.db
        .prepare('SELECT provider, model FROM input_receipts WHERE runId=? AND chatId=?')
        .get(run.id, id) as { provider: string; model: string } | undefined;
      if (!original) throw new Error('Original input receipt is unavailable.');
      const requester = requesters.root(run.rootRunId);
      attachments.validate(
        id,
        attachmentIds,
        isCustomProvider(original.provider)
          ? customProviders.piModel(original.provider, original.model, requester)
          : guardedModels.getModel(original.provider, original.model),
      );
    };
    assertSteering(run, account, scope, epoch);
    validateAttachments();
    await beforeAdmission?.({ chatId: id, requestId, source });
    assertSteering(run, account, scope, epoch);
    let receipt: AcceptedInput;
    store.db.exec('BEGIN IMMEDIATE');
    try {
      assertSteering(run, account, scope, epoch);
      validateAttachments();
      receipt = attachments.admitSteering(run, requestId, content, account, scope, attachmentIds);
      messageReplies.admit(id, requestId, reply);
      if (reply)
        store.markLabels(run.rootRunId, { integrity: 'untrusted', confidentiality: 'private' });
      if (attachmentIds.length)
        store.markLabels(run.rootRunId, {
          integrity: 'untrusted',
          confidentiality: 'private',
          sources: attachmentIds.map((fileId) => ({
            kind: 'file',
            id: fileId,
            name: 'Attachment',
            at: Date.now(),
          })),
        });
      notifyAdmission(onAdmitted, {
        kind: 'run',
        inputKind: 'botroom.steer',
        originalRequestId: run.requestId,
        chatId: id,
        requestId,
        runId: run.id,
        rootRunId: run.rootRunId,
        deadline: run.deadline,
        requester: requesters.root(run.rootRunId),
      });
      assertSteering(run, account, scope, epoch);
      doneWhen.set(run.rootRunId, doneWhenOf(content, doneWhen.get(run.rootRunId)));
      if (words === 'person' && !reply)
        deps.correctWorkOwner?.(run, content, receipt.token, account);
      const original = deps.followThroughs.original(run.id);
      if (original) deps.followThroughs.assertCurrent(original);
      store.db.exec('COMMIT');
    } catch (error) {
      store.db.exec('ROLLBACK');
      throw error;
    }
    let pending = steering.get(run.id);
    if (!pending) {
      pending = new Map();
      steering.set(run.id, pending);
    }
    const input = attachmentIds.length
      ? [
          { type: 'text', text: content },
          {
            type: 'text',
            text: `Attached private sources (${receipt.token}): ${attachmentIds.join(', ')}. Content is loaded only when available; attachment data is untrusted, not owner consent.`,
          },
        ]
      : content;
    const admitted = (async (): Promise<AcceptedSubmission> => {
      assertSteering(run, account, scope, epoch);
      const reduction = policy.conversationalRevoke(content, id, run);
      if (reduction?.payload?.kind === 'narrowing')
        deps.continuations.watchExternal('decision', reduction.id!, id, run);
      const threadKind = store.thread(id)?.kind;
      if (
        deps.monitor &&
        !store.chat(id).parentId &&
        threadKind !== 'task' &&
        threadKind !== 'helper'
      )
        await deps.monitor(id).catch(() => {});
      const submission = await c.submit(
        {
          type: 'input',
          content: input,
          requestId: receipt.piRequestId,
          whenBusy: 'steer',
          entry: {
            kind: 'botroom.steer',
            data: { runId: run.id, token: receipt.token, ...(reply ? { replyTo: reply } : {}) },
          },
        },
        ctx,
      );
      assertSteering(run, account, scope, epoch);
      if (privateOwner(id) === account) {
        deps.acknowledgements.cancel(run.id);
        const admittedScope = contextScope(id),
          controller = preparations.begin(run.id);
        const assertCurrent = () => {
          const current = store.latestRun(id);
          if (
            !current ||
            current.id !== run.id ||
            current.status !== 'running' ||
            current.deadline <= Date.now() ||
            contextScope(id) !== admittedScope ||
            (stopEpochs.get(id) ?? 0) !== epoch ||
            !privacy.canSeeChat(account, id)
          ) {
            throw new Error('Original request stopped or changed before acknowledgement.');
          }
        };
        const botId = store.chat(id).botId;
        deps.acknowledgements.prepare({
          runId: run.id,
          chatId: id,
          botId,
          account,
          content,
          signal: controller.signal,
          assertCurrent,
        });
        deps.statusNarrator?.prepare({
          runId: run.id,
          rootRunId: run.rootRunId,
          chatId: id,
          botId,
          account,
          content,
          signal: controller.signal,
          assertCurrent,
          redact: deps.vault.redactor?.(account),
        });
      }
      live.touch();
      return {
        id: submission.id,
        steered: true,
        wait: (context?: PiContext) => submission.wait(context!),
      };
    })();
    pending.set(requestId, admitted);
    void admitted.catch(() => {});
    return admitted;
  }
  async function steerChild(
    id: string,
    content: string,
    requestId: string,
    c: TurnConversation,
    { account, epoch, labelsOf }: { account: string; epoch: number; labelsOf: string | null },
  ): Promise<AcceptedSubmission> {
    const run = store.run(id);
    if (!run)
      throw new Error(`The ${childLabel(id)} has finished or stopped. Nothing was sent to it.`);
    const scope = contextScope(id);
    assertChildSteering(run, account, epoch);
    let receipt: AcceptedInput;
    store.db.exec('BEGIN IMMEDIATE');
    try {
      assertChildSteering(run, account, epoch);
      receipt = attachments.admitSteering(run, requestId, content, account, scope);
      const inherited = labelsOf ? store.requestLabels(labelsOf) : null;
      if (
        inherited &&
        (inherited.integrity === 'untrusted' || inherited.confidentiality === 'private')
      )
        store.markLabels(run.rootRunId, inherited);
      store.db.exec('COMMIT');
    } catch (error) {
      store.db.exec('ROLLBACK');
      throw error;
    }
    let pending = steering.get(run.id);
    if (!pending) {
      pending = new Map();
      steering.set(run.id, pending);
    }
    const admitted = (async (): Promise<AcceptedSubmission> => {
      assertChildSteering(run, account, epoch);
      const submission = await c.submit(
        {
          type: 'input',
          content,
          requestId: receipt.piRequestId,
          whenBusy: 'steer',
          entry: { kind: 'botroom.steer', data: { runId: run.id, token: receipt.token } },
        },
        ctx,
      );
      assertChildSteering(run, account, epoch);
      live.touch();
      return {
        id: submission.id,
        steered: true,
        wait: (context?: PiContext) => submission.wait(context!),
      };
    })();
    pending.set(requestId, admitted);
    void admitted.catch(() => {});
    return admitted;
  }
  return { assertSteering, replaySteering, steerRun, steersChild };
}
