import type { ToolWrapperDeps } from '../tool-wrapper.ts';
import { createRetry } from '../../conversation/index.ts';
import { OPENROUTER } from '../../models/index.ts';
import type { Submit } from '../../conversation/index.ts';
import type { RunRow, ChatRow } from '../../store/index.ts';
import type { ModelRef, UsableModel } from '../../models/index.ts';
import type { Late } from './late.ts';
import type { AdmissionInput } from './admission-options.ts';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createDoctorRetry } from './doctor-retry.ts';

export async function readSavedInput(
  piStorage: AdmissionInput['piStorage'],
  id: string,
  run: Pick<RunRow, 'id' | 'requestId'>,
) {
  const record = await piStorage.submissionByRequest(id, run.requestId, ctx);
  const saved =
    record?.entry === undefined ? null : (await piStorage.entry(id, record.entry, ctx))?.entry;
  const message = saved?.model?.find((value) => value.role === 'user');
  const original =
    typeof message?.content === 'string' ? message.content : message?.content?.[0]?.text;
  return saved?.kind === 'botroom.input' &&
    saved.data?.runId === run.id &&
    typeof original === 'string'
    ? original
    : null;
}

type Extra = {
  submit: Submit;
  originOf: Late['originOf'];
  savedInput(id: string, run: Pick<RunRow, 'id' | 'requestId'>): Promise<string | null>;
  scheduledRoot: ToolWrapperDeps['scheduledRoot'];
  RETRY_FAILED: string[];
  RETRY_STALE: string;
};

export function wireRetry(before: AdmissionInput, late: Late, extra: Extra) {
  const {
    store,
    chatOperationReferences,
    messageReplies,
    weather,
    currency,
    policy,
    requesters,
    privacy,
    groups,
    accountOf,
    preferences,
    piStorage,
    scheduleRuns,
    jobSearch,
    modelFallback,
    modelName,
    usableModelsNow,
    submissionStarts,
  } = before;
  const { submit, originOf, savedInput, scheduledRoot, RETRY_FAILED, RETRY_STALE } = extra;
  const retryDoctorTurn = createDoctorRetry(before, late, { submit, savedInput });
  function outsideTools(account: string) {
    const ecb = currency.provider === 'ecb';
    return [
      {
        id: 'convert_currency',
        name: 'Currency conversion',
        sends: 'Sends two currency codes and a date, never the amount.',
        service: ecb
          ? 'The ECB data API'
          : currency.baseUrl.includes('frankfurter.dev')
            ? 'Frankfurter, serving ECB reference rates'
            : 'A Frankfurter server you host',
        allowed: true,
        reason: null,
      },
      {
        id: 'weather',
        name: 'Weather',
        sends: 'Sends the place name a bot looks up.',
        service: weather.selfHosted ? 'An Open-Meteo server you host' : 'Open-Meteo.com',
        allowed: true,
        reason: null,
      },
      {
        id: 'job_search',
        name: 'Job search',
        sends: 'Sends the titles, places, companies and profiles a bot searches for.',
        service: 'Firecrawl Alexandria',
        allowed: true,
        reason: null,
        ...jobSearch.household(account),
      },
    ];
  }
  function currentModel(chat: Pick<ChatRow, 'id'>) {
    const run = store.run(chat.id);
    const answered = run
      ? modelFallback.attempts(run.id).findLast((row) => row.outcome === 'answered')
      : null;
    const receipt = run
      ? (store.db
          .prepare('SELECT provider, model FROM input_receipts WHERE runId=?')
          .get(run.id) as ModelRef | undefined)
      : null;
    const ref = answered || receipt || preferences.chatModel(chat.id).effective;
    return {
      provider: ref.provider,
      id: ref.model,
      name: modelName(accountOf(chat), ref),
      payPerUse: ref.provider === OPENROUTER,
    };
  }
  const {
    retryState,
    retryView,
    handoffState,
    handoffRefusal,
    handoffToolsRan,
    assertHandoffResend,
    resendHandoff,
    retryTurn,
  } = createRetry({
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
    onAdmitted: (native) => {
      if (native.kind === 'run' && native.inputKind === 'botroom.input') {
        chatOperationReferences.bindOwnerRun({
          account: native.requester,
          chatId: native.chatId,
          nativeRequestId: native.requestId,
          runId: native.runId,
          source: 'retry',
        });
      }
    },
    originOf,
    savedInput,
    scheduledRoot,
    RETRY_FAILED,
    RETRY_STALE,
    get automation() {
      return late.automation;
    },
    get doctor() {
      return late.doctor;
    },
    get reminderRequests() {
      return late.reminderRequests;
    },
  });
  const ownWords = (runId: unknown) => late.reminderRequests.ownWords(runId);
  const humanTurn = (chat: Pick<ChatRow, 'id' | 'parentId'>) => {
    const run = store.run(chat.id);
    return !chat.parentId && !!run && ownWords(run.rootRunId);
  };
  const interactiveTurn = (chat: Pick<ChatRow, 'id' | 'parentId'>) =>
    humanTurn(chat) &&
    store.run(chat.id)!.id === store.run(chat.id)!.rootRunId &&
    !groups.backingChats().has(chat.id);
  const personRequested = (chat: Pick<ChatRow, 'id'>) => ownWords(store.run(chat.id)?.rootRunId);
  const modelListText = (list: UsableModel[]) =>
    list
      .map((m) => `${m.provider}/${m.id} (${m.name}${m.payPerUse ? ', pay per use' : ''})`)
      .join('; ') || 'none';
  async function requestableModel(
    chat: Pick<ChatRow, 'id'>,
    value: { provider: string; id: string } | null | undefined,
    { paid }: { paid: boolean },
  ) {
    const usable = await usableModelsNow(accountOf(chat));
    const found = value && usable.find((m) => m.provider === value.provider && m.id === value.id);
    if (!found)
      throw new Error(
        `${value?.provider}/${value?.id} isn’t a model this request can use. Valid models: ${modelListText(usable)}. Nothing changed.`,
      );
    if (found.payPerUse && !paid)
      throw new Error(
        `${found.name} is pay per use. A bot can choose a pay-per-use model only when a person asks for it in their own message, not in delegated, scheduled or automatic work. Subscription models: ${modelListText(usable.filter((m) => !m.payPerUse))}. Nothing changed.`,
      );
    return found;
  }
  return {
    retryDoctorTurn,
    outsideTools,
    currentModel,
    retryState,
    retryView,
    handoffState,
    handoffRefusal,
    handoffToolsRan,
    assertHandoffResend,
    resendHandoff,
    retryTurn,
    ownWords,
    humanTurn,
    interactiveTurn,
    personRequested,
    requestableModel,
  };
}
