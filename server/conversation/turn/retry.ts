import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { required } from '../../access/index.ts';
import { toolEffect } from '../../policy/index.ts';
import type { MessageQuoteValue } from '../../../contracts/index.ts';
import type { ChatRow, RunRow, Store } from '../../store/index.ts';
import type { InputReceiptRow } from '../attachment-rows.ts';
import type { ParentRun, PiStorage } from './pi-turn.ts';
import type { AdmissionNotification } from './native-admission.ts';
import type { Submit, SubmissionStart } from './admission-types.ts';
import { RETRY_BY_PERSON, startedWork } from './unfinished-attempt.ts';

type AdmittedModel = Pick<InputReceiptRow, 'provider' | 'model'>;
type RetryState = { run: RunRow; receipt: AdmittedModel; asker: string };
type ModelChoice = { provider: string; id: string };
type ScheduledRoot = { scheduleId: string; chatId: string };
type ModelAttempt = { outcome: string; failure?: string | null; provider: string; model: string };
type HandoffRefusal = 'gone' | 'group' | 'cannot_send' | 'not_allowed' | 'off' | 'tools';
export type RetryRequest = {
  account: string;
  actionId: string;
  model?: ModelChoice | null;
  scope?: string;
  regenerate?: boolean;
  content?: string | null;
  expectedRunId?: string | null;
};
export type RetryDeps = {
  store: Pick<Store, 'db' | 'latestRun' | 'chat'>;
  piStorage: PiStorage;
  privacy: {
    canSendIn(account: string, chatId: string): boolean;
    botUsableIn(chatId: string, botId: string): boolean;
  };
  policy: {
    decide(
      request: { action: string } | ReturnType<typeof toolEffect>,
      bots: string[],
    ): { decision: string };
  };
  groups: { groupOfChat(chatId: string): unknown };
  requesters: { root(rootRunId: string): string };
  modelFallback: { attempts(runId: string): ModelAttempt[] };
  preferences: {
    change(
      change: {
        botId: string;
        chatId: string;
        setting: 'chat_model';
        value: AdmittedModel;
        expectedRevision: number;
      },
      actor: 'human',
      requester: { account: string },
    ): { auditId: number; revision: number };
    chatModel(chatId: string): { revision: number };
  };
  messageReplies: { read(chatId: string, requestId: string): MessageQuoteValue | null };
  scheduleRuns: { forTask(chatId: string): { scheduleState: string } | null | undefined };
  submissionStarts: Map<string, SubmissionStart>;
  submit: Submit;
  onAdmitted?: AdmissionNotification | null;
  originOf: (runId: string) => string | undefined;
  savedInput: (chatId: string, run: RunRow) => Promise<string | null>;
  scheduledRoot: (rootRunId: string) => ScheduledRoot | null | undefined;
  RETRY_FAILED: readonly string[];
  RETRY_STALE: string;
  readonly automation: {
    requester(scheduleId: string): string | null | undefined;
    mayRun?: (account: string, chatId: string) => boolean;
  };
  readonly doctor?: { enabled(): boolean } | null;
  readonly reminderRequests: {
    words(rootRunId: string): { words?: 'person' | 'token'; tokenName?: string | null };
  };
};

const FORBIDDEN_IDS = new Set(['__proto__', 'constructor', 'prototype']);
const RETRY_ANSWERED = ['failed', 'completed'];
const RETRY_NOT_ASKER = 'Only the person who sent this can retry it.';

export function createRetry(deps: RetryDeps) {
  const {
    store,
    piStorage,
    privacy,
    policy,
    groups,
    requesters,
    modelFallback,
    preferences,
    messageReplies,
    scheduleRuns,
    submissionStarts,
    submit,
    onAdmitted = null,
    originOf,
    savedInput,
    scheduledRoot,
    RETRY_FAILED,
    RETRY_STALE,
  } = deps;
  function retryState(
    chat: Pick<ChatRow, 'id' | 'parentId'>,
    statuses: readonly string[] = RETRY_FAILED,
    { slices = false, latest }: { slices?: boolean; latest?: RunRow | null } = {},
  ): RetryState | null {
    if (chat.parentId) return null;
    const run = latest === undefined ? store.latestRun(chat.id) : (latest ?? undefined);
    if (
      !run ||
      !statuses.includes(run.status) ||
      (run.id !== run.rootRunId && !slices) ||
      originOf(run.rootRunId) !== 'owner'
    )
      return null;
    const receipt = store.db
      .prepare('SELECT provider, model FROM input_receipts WHERE runId=?')
      .get(run.id) as AdmittedModel | undefined;
    return receipt ? { run, receipt, asker: requesters.root(run.rootRunId) } : null;
  }
  const personRetryState = (chat: Pick<ChatRow, 'id' | 'parentId'>, latest?: RunRow | null) =>
    retryState(chat, RETRY_BY_PERSON, { slices: !groups.groupOfChat(chat.id), latest });
  function retryView(
    chat: Pick<ChatRow, 'id' | 'parentId'>,
    account: string,
    latest?: RunRow | null,
  ) {
    const state = personRetryState(chat, latest);
    if (!state) return null;
    const failed = [
      { provider: state.receipt.provider, id: state.receipt.model },
      ...modelFallback
        .attempts(state.run.id)
        .filter(
          (a) =>
            (a.outcome === 'failed' || a.outcome === 'skipped') && a.failure !== 'attempt_limit',
        )
        .map((a) => ({ provider: a.provider, id: a.model })),
    ];
    const unique = failed.filter(
      (ref, at) =>
        failed.findIndex((other) => other.provider === ref.provider && other.id === ref.id) === at,
    );
    return {
      runId: state.run.id,
      canRetry: state.asker === account,
      failedModels: state.run.status === 'failed' ? unique : [],
      startedWork: startedWork(store, state.run.rootRunId),
    };
  }
  function handoffState(chat: ChatRow): RetryState | null {
    if (!chat.parentId) return null;
    const run = store.latestRun(chat.id);
    if (!run || run.status !== 'failed') return null;
    const receipt = store.db
      .prepare('SELECT provider, model FROM input_receipts WHERE runId=?')
      .get(run.id) as AdmittedModel | undefined;
    if (!receipt) return null;
    if (run.id === run.rootRunId) {
      if (!run.requestId.startsWith('doctor-delegate-') || originOf(run.id) !== 'internal')
        return null;
    } else {
      if (
        !run.requestId.startsWith('delegate-') ||
        (originOf(run.rootRunId) !== 'owner' && !scheduledRoot(run.rootRunId))
      )
        return null;
      if (
        !['completed', 'failed'].includes(
          (
            store.db.prepare('SELECT status FROM runs WHERE id=?').get(run.rootRunId) as
              | Pick<RunRow, 'status'>
              | undefined
          )?.status as string,
        )
      )
        return null;
    }
    return { run, receipt, asker: requesters.root(run.rootRunId) };
  }
  function handoffSchedule(chat: ChatRow) {
    const run = store.latestRun(chat.id);
    if (!run) return null;
    const origin =
      run.id !== run.rootRunId
        ? run.rootRunId
        : (
            store.db
              .prepare(
                "SELECT rootRunId FROM runs WHERE chatId=? AND requestId LIKE 'delegate-%' AND id<>rootRunId ORDER BY created DESC, rowid DESC LIMIT 1",
              )
              .get(chat.id) as Pick<RunRow, 'rootRunId'> | undefined
          )?.rootRunId;
    return origin ? scheduledRoot(origin) : null;
  }
  function scheduleAllowsHandoff({ scheduleId, chatId }: ScheduledRoot, account: string): boolean {
    const schedule = store.db
      .prepare('SELECT chatId, enabled FROM schedules WHERE id=?')
      .get(scheduleId) as { chatId: string; enabled: number } | undefined;
    if (
      !schedule ||
      schedule.enabled !== 1 ||
      schedule.chatId !== chatId ||
      deps.automation.requester(scheduleId) !== account ||
      !deps.automation.mayRun!(account, chatId)
    )
      return false;
    let where: ChatRow;
    try {
      where = store.chat(chatId);
    } catch {
      return false;
    }
    return (
      policy.decide({ action: 'schedule' }, [...where.lineage, where.botId]).decision === 'allow'
    );
  }
  function handoffRefusal(chat: ChatRow, account: string): HandoffRefusal | null {
    let parent: ChatRow;
    try {
      parent = store.chat(chat.parentId as string);
    } catch {
      return 'gone';
    }
    if (groups.groupOfChat(chat.id) || groups.groupOfChat(parent.id)) return 'group';
    if (!privacy.canSendIn(account, parent.id)) return 'cannot_send';
    if (!privacy.botUsableIn(parent.id, chat.botId)) return 'not_allowed';
    if (
      policy.decide(toolEffect('message_bot', { bot: chat.botId }), [
        ...parent.lineage,
        parent.botId,
      ]).decision !== 'allow'
    )
      return 'not_allowed';
    const scheduled = handoffSchedule(chat);
    return scheduled && !scheduleAllowsHandoff(scheduled, account) ? 'not_allowed' : null;
  }
  function handoffToolsRan(chatId: string, run: Pick<RunRow, 'created'>): boolean {
    return !!store.db
      .prepare("SELECT 1 FROM activity WHERE chatId=? AND kind='tool' AND created>=? LIMIT 1")
      .get(chatId, new Date(run.created).toISOString());
  }
  const HANDOFF_REFUSALS = Object.freeze({
    gone: 'That hand-off’s chat is gone.',
    group: 'A group’s chat is never resent.',
    cannot_send: 'The person who asked can no longer send in the delegating chat.',
    not_allowed: 'Delegation to this bot is no longer allowed.',
    off: 'The doctor is switched off.',
    tools: 'The failed run had already used tools.',
  });
  const handoffRefused = (reason: HandoffRefusal) =>
    Object.assign(new Error(HANDOFF_REFUSALS[reason]), { handoffRefusal: reason });
  function assertHandoffResend(
    id: string,
    requestId: string,
    {
      account,
      source,
      parentRun,
      retryOf,
    }: { account: string; source: string; parentRun?: ParentRun | null; retryOf?: string | null },
  ) {
    if (source !== 'internal' || parentRun || !retryOf || !requestId.startsWith('doctor-delegate-'))
      throw new Error('Not a doctor hand-off.');
    const chat = store.chat(id),
      state = handoffState(chat);
    if (!state || state.run.id !== retryOf) throw new Error(RETRY_STALE);
    if (state.asker !== account) throw new Error(RETRY_NOT_ASKER);
    if (!deps.doctor?.enabled()) throw handoffRefused('off');
    const refusal = handoffRefusal(chat, account);
    if (refusal) throw handoffRefused(refusal);
    if (handoffToolsRan(id, state.run)) throw handoffRefused('tools');
  }
  async function resendHandoff(
    id: string,
    { account, actionId }: { account: string; actionId: string },
  ) {
    required(actionId, 'Action ID', 160);
    if (!/^doctor-[\w-]{1,100}-[1-9]$/.test(actionId)) throw new Error('Unsupported action.');
    const chat = store.chat(id);
    const requestId = `doctor-delegate-${actionId.slice('doctor-'.length)}`;
    const starting = submissionStarts.get(id);
    if (starting?.requestId === requestId) {
      if (starting.account !== account) throw new Error(RETRY_NOT_ASKER);
      return { id: (await starting.promise!).id, replayed: true };
    }
    const started = store.db
      .prepare('SELECT rootRunId, status FROM runs WHERE chatId=? AND requestId=?')
      .get(id, requestId) as Pick<RunRow, 'rootRunId' | 'status'> | undefined;
    if (started) {
      if (requesters.root(started.rootRunId) !== account) throw new Error(RETRY_NOT_ASKER);
      const record = await piStorage.submissionByRequest(id, requestId, ctx);
      if (record) return { id: record.id, replayed: true };
      if (started.status === 'unsent') throw new Error('That attempt never started. Try again.');
    }
    const state = handoffState(chat);
    if (!state) throw new Error(RETRY_STALE);
    if (state.asker !== account) throw new Error(RETRY_NOT_ASKER);
    const original = await savedInput(id, state.run);
    if (original === null) throw new Error('That message wasn’t saved, so it can’t be sent again.');
    const chosen = { provider: state.receipt.provider, model: state.receipt.model };
    if (FORBIDDEN_IDS.has(chosen.provider) || FORBIDDEN_IDS.has(chosen.model))
      throw new Error('Choose a model by provider and id.');
    const submission = await submit(id, original, requestId, null, {
      source: 'internal',
      account,
      model: chosen,
      retryOf: state.run.id,
      retryFrom: RETRY_FAILED,
      handoffResend: true,
    });
    return { id: submission.id };
  }
  async function retryTurn(
    id: string,
    {
      account,
      actionId,
      model = null,
      scope = 'once',
      regenerate = false,
      content: replacement = null,
      expectedRunId = null,
    }: RetryRequest,
  ) {
    required(actionId, 'Action ID', 160);
    if (scope !== 'once' && scope !== 'chat')
      throw new Error('Choose whether the model is for this reply or the rest of the chat.');
    if (scope === 'chat' && !model)
      throw new Error('Choose a model to use for the rest of this chat.');
    if (
      model !== null &&
      (typeof model !== 'object' ||
        Array.isArray(model) ||
        Object.keys(model).some((key) => !['provider', 'id'].includes(key)) ||
        typeof model.provider !== 'string' ||
        typeof model.id !== 'string' ||
        !model.provider ||
        !model.id)
    )
      throw new Error('Choose a model by provider and id.');
    const chat = store.chat(id);
    const requestId = `retry-${actionId}`;
    const starting = submissionStarts.get(id);
    if (starting?.requestId === requestId) {
      if (starting.account !== account) throw new Error(RETRY_NOT_ASKER);
      return { id: (await starting.promise!).id, replayed: true };
    }
    const started = store.db
      .prepare('SELECT rootRunId, status FROM runs WHERE chatId=? AND requestId=?')
      .get(id, requestId) as Pick<RunRow, 'rootRunId' | 'status'> | undefined;
    if (started) {
      if (requesters.root(started.rootRunId) !== account) throw new Error(RETRY_NOT_ASKER);
      const record = await piStorage.submissionByRequest(id, requestId, ctx);
      if (record) return { id: record.id, replayed: true };
      if (started.status === 'unsent') throw new Error('That attempt never started. Try again.');
    }
    if (typeof regenerate !== 'boolean') throw new Error('Regenerate is true or false.');
    if (replacement !== null && (typeof replacement !== 'string' || !replacement.trim()))
      throw new Error('Write the message to send.');
    const answered = regenerate || replacement !== null;
    const from = answered ? RETRY_ANSWERED : RETRY_BY_PERSON;
    const state = answered ? retryState(chat, from) : personRetryState(chat);
    if (!state) throw new Error(RETRY_STALE);
    if (expectedRunId !== null && state.run.id !== expectedRunId) throw new Error(RETRY_STALE);
    if (state.asker !== account) throw new Error(RETRY_NOT_ASKER);
    const asking =
      state.run.id === state.run.rootRunId
        ? state.run
        : (store.db.prepare('SELECT * FROM runs WHERE id=?').get(state.run.rootRunId) as
            | RunRow
            | undefined);
    const original = asking ? await savedInput(id, asking) : null;
    if (!asking || original === null)
      throw new Error('That message wasn’t saved, so it can’t be retried. Send it again.');
    const content = replacement ?? original;
    const chosen = model
      ? { provider: model.provider, model: model.id }
      : { provider: state.receipt.provider, model: state.receipt.model };
    if (FORBIDDEN_IDS.has(chosen.provider) || FORBIDDEN_IDS.has(chosen.model))
      throw new Error('Choose a model by provider and id.');
    const asked = deps.reminderRequests.words(state.run.rootRunId),
      edited = replacement !== null && replacement !== original;
    const reply = messageReplies.read(id, asking.requestId);
    const submission = await submit(id, content, requestId, null, {
      source: 'owner',
      ...(edited || asked.words === 'person' ? { words: 'person' } : asked),
      account,
      model: chosen,
      retryOf: state.run.id,
      retryFrom: from,
      edited,
      reply,
      ...(onAdmitted ? { onAdmitted } : {}),
    });
    let chatModel: { auditId: number; revision: number } | { error: string | undefined } | null =
      null;
    if (scope === 'chat') {
      try {
        const changed = preferences.change(
          {
            botId: chat.botId,
            chatId: id,
            setting: 'chat_model',
            value: chosen,
            expectedRevision: preferences.chatModel(id).revision,
          },
          'human',
          { account },
        );
        chatModel = { auditId: changed.auditId, revision: changed.revision };
      } catch (error) {
        chatModel = { error: (error as { message?: string }).message };
      }
    }
    return { id: submission.id, ...(chatModel ? { chatModel } : {}) };
  }

  return {
    retryState,
    retryView,
    handoffState,
    handoffRefusal,
    handoffToolsRan,
    assertHandoffResend,
    resendHandoff,
    retryTurn,
  };
}
