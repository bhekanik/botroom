import { ComputerFileHandoff } from '../../computers/index.ts';
import { BotNotifications, BotRosterPreferences } from '../../bots/index.ts';
import { Devices } from '../../identity/index.ts';
import {
  Presence,
  Apns,
  Calls,
  LiveActivities,
  Push,
  describeResultEntry,
} from '../../notifications/index.ts';
import { Meetings } from '../../work/index.ts';
import {
  RequestEnd,
  resultOwed,
  RESULT_SUFFIX,
  createSavedFiles,
} from '../../conversation/index.ts';
import { filterAttention } from '../../application/index.ts';
import type { Late } from './late.ts';
import type { Supplied } from './options.ts';
import type { StoresStage } from './stores.ts';
import type { ComputersStage } from './computers.ts';
import type { ProvidersStage } from './providers.ts';
import type { ConversationStage } from './conversation.ts';
import type { AdmissionStage } from './admission.ts';
import type { BackgroundStage } from './background.ts';
import type { UtilityModelsStage } from './utility-models.ts';

const RESULT_ASK_RETRY_MS = 500,
  RESULT_ASK_TRIES = 240;
const REQUEST_RESULT =
  'Botroom (automatic, not the person): this request has ended, and the person has seen no result. Send the result now as one message that leads with the answer. If the work failed, was blocked or was cut short, say in one plain sentence what happened and what you need from the person. Do not redo work, repeat completed effects or start new work. If your earlier message already gave the full answer, end without a reply.';

type Before = Pick<Supplied, 'keySecret' | 'pushOptions'> &
  Pick<UtilityModelsStage, 'delegatedRuns'> &
  Pick<StoresStage, 'store' | 'execution' | 'requesters' | 'privacy' | 'attachments'> &
  Pick<ComputersStage, 'cloud'> &
  Pick<ProvidersStage, 'modelFallback'> &
  Pick<ConversationStage, 'events' | 'live' | 'isBusy' | 'monitor' | 'transcript'> &
  Pick<AdmissionStage, 'inputEvidence' | 'submit' | 'quietCards' | 'originOf'> &
  Pick<BackgroundStage, 'attention'>;

export function wireNotifications(before: Before, late: Late) {
  const {
    keySecret,
    pushOptions,
    store,
    execution,
    requesters,
    privacy,
    attachments,
    cloud,
    modelFallback,
    events,
    live,
    isBusy,
    monitor,
    transcript,
    inputEvidence,
    submit,
    quietCards,
    originOf,
    attention,
  } = before;
  const presence = new Presence();
  const { apns: apnsOptions, ...webPushOptions } = pushOptions;
  const botNotifications = new BotNotifications(store.db);
  const botRoster = new BotRosterPreferences(store.db);
  const devices = new Devices({ db: store.db });
  const apns = new Apns({
    devices,
    muted: (account, botId) => botNotifications.muted(account, botId),
    activeMacs: (account) => presence.activeMacs(account),
    ...apnsOptions,
  });
  const liveActivities = new LiveActivities({ db: store.db, apns });
  live.follow(liveActivities);
  const calls = new Calls({
    db: store.db,
    apns,
    bus: events,
    muted: (account, botId) => botNotifications.muted(account, botId),
    botName: (botId) => {
      try {
        return store.bot(botId).name;
      } catch {
        return 'Bot';
      }
    },
    log: (chatId, kind, message) => store.log(chatId, kind, message),
  });
  const meetings = new Meetings({ db: store.db });
  late.calls = calls;
  const push = new Push({
    db: store.db,
    apns,
    calls,
    muted: (account, botId) => botNotifications.muted(account, botId),
    secret: keySecret,
    store,
    privacy,
    attention,
    bus: events,
    presence,
    visibleItems: (items, account) =>
      filterAttention({ chats: [], items, received: [], unread: [] }, privacy, account, {
        store,
        execution,
      }).items,
    hasUnreadReplies: (account, chatId) =>
      attention
        .unread(account)
        .some((event) => event.chatId === chatId && event.kind !== 'failure'),
    ...webPushOptions,
  });
  push.start();
  late.requestEnd = new RequestEnd({
    store,
    push,
    requesters,
    origin: originOf,
    pending: () => attention.pending(),
    openContinuations: (root) => late.continuations.open(root) || before.delegatedRuns.open(root),
    resultOwed: async (chatId, rootRunId) => {
      const runIds = (
        store.db.prepare('SELECT id FROM runs WHERE rootRunId=?').all(rootRunId) as { id: string }[]
      ).map((row) => row.id);
      return resultOwed((await transcript(chatId)).entries ?? [], runIds, quietCards(chatId));
    },
    describeResult: async (chatId, rootRunId) => {
      const runIds = (
        store.db.prepare('SELECT id FROM runs WHERE rootRunId=?').all(rootRunId) as { id: string }[]
      ).map((row) => row.id);
      const view = await transcript(chatId);
      return describeResultEntry(view.entries ?? [], runIds);
    },
    askForResult: (chatId, run) => {
      const root = store.db
        .prepare('SELECT id,requestId FROM runs WHERE id=?')
        .get(run.rootRunId) as { id: string; requestId: string } | undefined;
      if (!root || late.closing) return;
      const attempts = modelFallback.attempts(run.id);
      const failedModels = new Set(
        attempts
          .filter((attempt) => attempt.outcome !== 'answered')
          .map((attempt) => `${attempt.provider}\u0000${attempt.model}`),
      );
      const answered = attempts.findLast(
        (attempt) =>
          attempt.outcome === 'answered' &&
          !failedModels.has(`${attempt.provider}\u0000${attempt.model}`),
      );
      const admitted = store.db
        .prepare('SELECT provider, model FROM input_receipts WHERE runId=?')
        .get(run.id);
      const admittedRef =
        admitted &&
        'provider' in admitted &&
        'model' in admitted &&
        admitted.provider &&
        admitted.model
          ? { provider: String(admitted.provider), model: String(admitted.model) }
          : null;
      const model = answered
        ? { provider: answered.provider, model: answered.model }
        : admittedRef && !failedModels.has(`${admittedRef.provider}\u0000${admittedRef.model}`)
          ? admittedRef
          : null;
      const ask = async (tries: number) => {
        if (late.closing) return;
        const latest = store.latestRun(chatId);
        if (latest && latest.rootRunId !== root.id && originOf(latest.rootRunId) === 'owner')
          return;
        if (await isBusy(chatId)) {
          if (tries > 0) setTimeout(() => void ask(tries - 1), RESULT_ASK_RETRY_MS).unref?.();
          return;
        }
        await submit(
          chatId,
          REQUEST_RESULT,
          `${root.requestId}${RESULT_SUFFIX}`,
          { rootRunId: root.id },
          { source: 'internal', account: requesters.root(root.id), model },
        );
      };
      setTimeout(
        () =>
          void ask(RESULT_ASK_TRIES).catch((error) => {
            if (!late.closing)
              store.log(
                chatId,
                'error',
                `Couldn’t ask for this request’s result: ${(error as Error).message}`,
              );
          }),
        100,
      ).unref?.();
    },
  });
  live.start();

  const savedFiles = createSavedFiles({ db: store.db, monitor, store });
  const computerFiles = new ComputerFileHandoff({
    store,
    privacy,
    cloud,
    attachment: async (chatId, id, assertCurrent) => {
      const receipt = store.db
        .prepare(
          `SELECT runId, requestId FROM input_receipts WHERE chatId=?
        AND EXISTS (SELECT 1 FROM json_each(fileIds) WHERE value=?)
        UNION ALL
        SELECT runId, requestId FROM steering_receipts WHERE chatId=?
        AND EXISTS (SELECT 1 FROM json_each(fileIds) WHERE value=?)
        LIMIT 1`,
        )
        .get(chatId, id, chatId, id) as { runId: string; requestId: string } | undefined;
      if (
        !receipt ||
        !(await inputEvidence(receipt.runId, receipt.requestId, assertCurrent)).submission
      )
        throw new Error(
          'Choose an attachment from an accepted message in this conversation. Nothing was placed.',
        );
      assertCurrent();
      const source = await attachments.bytes(chatId, id);
      const assertAvailable = () => {
        const current = attachments.row(chatId, id);
        if (
          current.status !== 'linked' ||
          current.expires <= Date.now() ||
          current.hash !== source.row.hash
        )
          throw new Error(
            'The attachment expired or was deleted. A copy already sent to the computer can remain in its inbox.',
          );
      };
      assertAvailable();
      return { ...source, assertAvailable };
    },
  });
  late.workbookFiles = savedFiles;
  late.computerFiles = computerFiles;
  return {
    presence,
    botNotifications,
    botRoster,
    devices,
    apns,
    liveActivities,
    calls,
    meetings,
    push,
    savedFiles,
  };
}

export type NotificationsStage = ReturnType<typeof wireNotifications>;
