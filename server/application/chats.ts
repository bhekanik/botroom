import { createHash } from 'node:crypto';
import { SubmitMessage } from '../../contracts/index.ts';
import {
  ChatState,
  OperationReceipt,
  type ChatStateValue,
  type OperationReceiptValue,
  type PublicEntryValue,
} from '../../contracts/index.ts';
import { UserRefusal, ApplicationFailure, OperationIdentityConflict } from '../access/index.ts';
import {
  ChatOperationReferences,
  type ChatOperationReference,
} from './chat-operation-references.ts';
import type { Principal } from '../access/index.ts';
import type { AdmissionNotification, NativeAdmission } from '../conversation/index.ts';
import type { InvalidationFeed } from './events.ts';
import type { InvalidationValue } from '../../contracts/index.ts';
import type { MessageQuoteValue, MessageTargetValue } from '../../contracts/index.ts';

type NativeId = string | number;
type Submission = { id: NativeId; dream?: boolean; steered?: boolean };
export type RunEvidence = {
  inputRequestId: string;
  run: {
    id: string;
    chatId: string;
    requestId: string;
    rootRunId: string;
    status: string;
    requester: string;
  } | null;
  submission: { id: NativeId; status: string; answer?: NativeId } | null;
  output?: PublicEntryValue;
};
export type DreamEvidence = {
  id: string;
  chatId: string;
  status: string;
  report?: OperationReceiptValue['report'];
};
export type ChatApplicationDependencies = {
  references: ChatOperationReferences;
  hasUncertainty: (runId: string) => boolean;
  hasDispatch: (runId: string) => boolean;
  assertChat: (principal: Principal, chatId: unknown, action: 'read' | 'send' | 'receipt') => void;
  ownOperation?: (principal: Principal, operationId: string) => boolean;
  bound?: (principal: Principal, operationId: string) => void;
  assertDream: (principal: Principal, jobId: string) => void;
  nativeRequestExists: (nativeRequestId: string) => boolean;
  noteClientSurface?: (chatId: string, surface: unknown) => void;
  submit: (
    chatId: unknown,
    text: unknown,
    requestId: unknown,
    parent: null,
    options: {
      source: 'owner';
      words: 'person' | 'token';
      tokenName?: string;
      attachmentIds: unknown;
      account: string;
      onAdmitted?: AdmissionNotification;
      reply?: MessageQuoteValue;
    },
  ) => Promise<Submission>;
  readReply?: (
    principal: Principal,
    chatId: string,
    target: MessageTargetValue,
  ) => Promise<MessageQuoteValue>;
  readRun: (
    principal: Principal,
    reference: Readonly<ChatOperationReference>,
  ) => Promise<RunEvidence>;
  readDream: (jobId: string) => Promise<DreamEvidence | null>;
  readState: (principal: Principal, selected: string | null) => Promise<ChatStateValue>;
  events?: InvalidationFeed;
};

const fingerprint = (
  principal: Principal,
  chatId: string,
  text: string,
  attachmentIds: string[],
  replyTo?: MessageTargetValue,
) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        'chat.submit',
        principal.account,
        chatId,
        text,
        attachmentIds,
        ...(replyTo ? [replyTo.entryId, replyTo.messageIndex] : []),
      ]),
    )
    .digest('hex');
const words = (principal: Principal) =>
  principal.token
    ? { words: 'token' as const, tokenName: principal.token.name }
    : { words: 'person' as const };
const missing = () => new ApplicationFailure('not_found', 'Operation not found.', 'unknown');
const conflict = () =>
  new ApplicationFailure(
    'idempotency_conflict',
    'This operation identity already belongs to different input.',
  );

export function createChatApplication(deps: ChatApplicationDependencies) {
  const pending = new Map<string, { hash: string; promise: Promise<OperationReceiptValue> }>();

  function checkedReference(principal: Principal, operationId: string) {
    const reference = deps.references.find(principal.account, operationId);
    if (!reference) throw missing();
    if (
      principal.token &&
      !principal.token.scopes.includes('read') &&
      !deps.ownOperation?.(principal, operationId)
    )
      throw missing();
    deps.assertChat(principal, reference.chatId, 'receipt');
    return reference;
  }

  async function operation(principal: Principal, inputId: string): Promise<OperationReceiptValue> {
    const parsedId = SubmitMessage.shape.operationId.safeParse(inputId);
    if (!parsedId.success)
      throw new ApplicationFailure('invalid_input', 'Use a valid operation identity.');
    const operationId = parsedId.data;
    const reference = checkedReference(principal, operationId);
    const base = {
      operationId,
      operation: 'chat.submit' as const,
      chatId: reference.chatId,
      admission: 'accepted' as const,
    };
    if (reference.ownerKind === 'dream') {
      deps.assertDream(principal, reference.ownerId);
      const job = await deps.readDream(reference.ownerId);
      checkedReference(principal, operationId);
      deps.assertDream(principal, reference.ownerId);
      if (job && job.id !== reference.ownerId) throw missing();
      if (!job)
        return OperationReceipt.parse({
          ...base,
          execution: 'unknown',
          native: { kind: 'dream', jobId: reference.ownerId },
          errorCode: 'outcome_unknown',
        });
      const execution = ['completed', 'no-op'].includes(job.status)
        ? 'succeeded'
        : job.status === 'running' || job.status === 'recovery_waiting'
          ? 'running'
          : job.status === 'stopped'
            ? 'cancelled'
            : job.status === 'interrupted'
              ? 'interrupted'
              : 'failed';
      return OperationReceipt.parse({
        ...base,
        execution,
        native: { kind: 'dream', jobId: job.id },
        ...(job.report === undefined ? {} : { report: job.report }),
      });
    }
    const evidence = await deps.readRun(principal, reference);
    checkedReference(principal, operationId);
    const { run, submission } = evidence;
    if (
      run &&
      (run.id !== reference.ownerId ||
        run.chatId !== reference.chatId ||
        evidence.inputRequestId !== reference.nativeRequestId ||
        run.requester !== principal.account)
    )
      throw missing();
    const terminalWithoutAnswer =
      !evidence.output &&
      (submission?.status === 'unanswered' ||
        (run !== null &&
          ['failed', 'expired', 'unsent', 'interrupted', 'cancelled'].includes(run.status)));
    const uncertain =
      deps.hasUncertainty(reference.ownerId) ||
      (terminalWithoutAnswer && deps.hasDispatch(reference.ownerId));
    const missingAnswer =
      submission?.status === 'done' &&
      (!evidence.output || submission.answer !== evidence.output.id);
    const execution =
      uncertain || !run || missingAnswer
        ? 'unknown'
        : run.status === 'cancelled'
          ? 'cancelled'
          : run.status === 'interrupted'
            ? 'interrupted'
            : run.status === 'failed' || run.status === 'expired' || run.status === 'unsent'
              ? 'failed'
              : submission?.status === 'done'
                ? 'succeeded'
                : submission?.status === 'unanswered'
                  ? 'failed'
                  : run.status === 'completed'
                    ? 'unknown'
                    : 'running';
    const result =
      submission?.answer === undefined || missingAnswer
        ? {}
        : { result: { chatId: reference.chatId, entryId: submission.answer } };
    return OperationReceipt.parse({
      ...base,
      execution,
      native: {
        kind: 'run',
        runId: reference.ownerId,
        ...(submission ? { submissionId: submission.id } : {}),
      },
      ...result,
      ...(evidence.output ? { output: evidence.output } : {}),
      ...(uncertain || !run || !submission || missingAnswer
        ? { errorCode: 'outcome_unknown' }
        : {}),
    });
  }

  async function submit(
    principal: Principal,
    chatId: string,
    input: unknown,
  ): Promise<OperationReceiptValue> {
    const validation = SubmitMessage.safeParse(input);
    if (!validation.success)
      throw new ApplicationFailure(
        'invalid_input',
        'Send a valid operationId, text and attachmentIds.',
      );
    const parsed = validation.data;
    deps.assertChat(principal, chatId, 'send');
    const hash = fingerprint(principal, chatId, parsed.text, parsed.attachmentIds, parsed.replyTo);
    const prior = deps.references.find(principal.account, parsed.operationId);
    if (prior) {
      if (prior.payloadHash !== hash || prior.chatId !== chatId) throw conflict();
      return operation(principal, parsed.operationId);
    }
    if (deps.references.hasIdentity(principal.account, parsed.operationId)) throw conflict();
    const key = JSON.stringify([principal.account, parsed.operationId]);
    const active = pending.get(key);
    if (active) {
      if (active.hash !== hash) throw conflict();
      await active.promise;
      return operation(principal, parsed.operationId);
    }
    const nativeRequestId = `v1:${createHash('sha256')
      .update(JSON.stringify([principal.account, parsed.operationId]))
      .digest('hex')}`;
    if (deps.nativeRequestExists(nativeRequestId))
      throw new ApplicationFailure(
        'outcome_unknown',
        'The original input exists without a recoverable operation binding. Do not send it as new work.',
        'unknown',
      );
    const onAdmitted = (native: NativeAdmission) => {
      deps.assertChat(principal, chatId, 'send');
      if (
        native.chatId !== chatId ||
        native.requestId !==
          (native.kind === 'dream' ? `owner:${nativeRequestId}` : nativeRequestId) ||
        (native.kind === 'run' && native.requester !== principal.account)
      )
        throw new ApplicationFailure('operation_denied', 'Original request authority changed.');
      if (
        native.kind === 'run' &&
        native.inputKind === 'botroom.steer' &&
        !deps.references.isMappedRun(native.runId)
      ) {
        throw new ApplicationFailure(
          'operation_denied',
          'This turn began outside the recoverable API. Wait for it to finish before sending this input.',
        );
      }
      if (native.kind === 'dream') deps.assertDream(principal, native.jobId);
      deps.references.bind({
        account: principal.account,
        operationId: parsed.operationId,
        chatId,
        payloadHash: hash,
        nativeRequestId,
        ownerKind: native.kind,
        ownerId: native.kind === 'run' ? native.runId : native.jobId,
        createdAt: Date.now(),
      });
      deps.bound?.(principal, parsed.operationId);
    };
    const promise: Promise<OperationReceiptValue> = Promise.resolve()
      .then(async () => {
        try {
          let reply: MessageQuoteValue | undefined;
          if (parsed.replyTo) {
            deps.assertChat(principal, chatId, 'read');
            if (!deps.readReply)
              throw new ApplicationFailure('unavailable', 'Replies are unavailable.');
            reply = await deps.readReply(principal, chatId, parsed.replyTo);
            deps.assertChat(principal, chatId, 'send');
          }
          await deps.submit(chatId, parsed.text, nativeRequestId, null, {
            source: 'owner',
            ...words(principal),
            attachmentIds: parsed.attachmentIds,
            account: principal.account,
            onAdmitted,
            ...(reply ? { reply } : {}),
          });
        } catch (error) {
          const admitted = deps.references.find(principal.account, parsed.operationId);
          if (!admitted) {
            if (error instanceof OperationIdentityConflict) throw conflict();
            if (error instanceof UserRefusal)
              throw new ApplicationFailure('unavailable', error.message);
            throw error;
          }
          if (admitted.payloadHash !== hash || admitted.chatId !== chatId) throw conflict();
        }
        const binding = deps.references.find(principal.account, parsed.operationId);
        if (!binding)
          throw new ApplicationFailure(
            'outcome_unknown',
            'The input outcome could not be correlated. Recover it before sending new work.',
            'unknown',
          );
        if (binding.payloadHash !== hash || binding.chatId !== chatId) throw conflict();
        return operation(principal, parsed.operationId);
      })
      .finally(() => {
        if (pending.get(key) === entry) pending.delete(key);
      });
    const entry = { hash, promise };
    pending.set(key, entry);
    return promise;
  }

  return {
    submit,
    noteClientSurface: (chatId: string, surface: unknown) => {
      deps.noteClientSurface?.(chatId, surface);
    },
    operation,
    position: () => deps.events?.position() ?? null,
    subscribe(
      principal: Principal,
      since: string | null,
      listener: (event: InvalidationValue) => void,
    ) {
      if (!deps.events)
        throw new ApplicationFailure(
          'unavailable',
          'Live observation is unavailable. Read current state instead.',
        );
      return deps.events.subscribe(principal, since, listener);
    },
    async state(principal: Principal, selected: string | null) {
      if (selected !== null) deps.assertChat(principal, selected, 'read');
      const state = await deps.readState(principal, selected);
      if (selected !== null) deps.assertChat(principal, selected, 'read');
      return ChatState.parse(state);
    },
  };
}
export type ChatApplication = ReturnType<typeof createChatApplication>;
