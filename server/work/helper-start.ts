import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { reportNotice } from '../tools/index.ts';
import { redactDeep } from '../vault/index.ts';
import { helperAnswer, helperPrompt, modelOf, trailOf } from './helper-context.ts';
import type { Context } from '@earendil-works/chord/context';
import type { BotRow, ChatRow, RunRow, Store } from '../store/index.ts';
import type { DelegationRequest } from '../policy/index.ts';
import type { Helpers } from './bounded-helpers.ts';
import type { DelegatedAuthority } from './delegated-run-records.ts';
import type { HelperModel, HelperRunRow, HelperStart, TrailStep } from './helper-run-records.ts';
import type { ConversationGoals } from './todo-list.ts';

export const MAIN_BOT_TOOLS: ReadonlySet<string> = Object.freeze(
  new Set([
    'ask_user',
    'resolve_user_request',
    'user_requests',
    'request_credential',
    'request_workspace_timezone',
    'propose_task_card',
    'propose_goal',
    'propose_permission',
    'propose_access',
    'propose_skill',
    'propose_schedule',
    'propose_setting',
    'watch_arrivals',
    'manage_schedule',
    'set_responsibility',
    'change_setting',
    'rename_self',
    'set_model',
    'set_bots_model',
    'remember',
    'remember_about_you',
    'decide_about_you_proposal',
    'remember_constraint',
    'forget_constraint',
    'decide_constraint',
    'show_html',
    'todo',
    'run_outcome',
  ]),
);
const NESTED_TOOLS: ReadonlySet<string> = Object.freeze(
  new Set([...MAIN_BOT_TOOLS, 'helper_run', 'helper_steer']),
);
export const helperMayCall = (name: string) => !MAIN_BOT_TOOLS.has(name);
export const PERSON_WORDS = Object.freeze({ messages: 6, chars: 16_000 });

const NEXT_SLICE_POLL_MS = 250;

type CapturedRun = Pick<RunRow, 'id' | 'rootRunId' | 'deadline' | 'created'>;
type Capture = { run: CapturedRun; stopEpoch: number };
type Submission = { wait(context: Context): Promise<unknown> };
type Submit = (
  chatId: string,
  content: string,
  requestId: string,
  parent: null,
  options: {
    source: string;
    account: string;
    labelsOf: string;
    model: { provider: string; model: string };
    workParentRunId?: string;
  },
) => Promise<Submission>;
export type Stuck = { why: string; brief: string };
export type HelperStartDeps = {
  store: Pick<Store, 'db' | 'run' | 'latestRun' | 'thread'>;
  helpers: Pick<
    Helpers,
    | 'hasRoom'
    | 'open'
    | 'settle'
    | 'trim'
    | 'resume'
    | 'continueInBackground'
    | 'forChat'
    | 'receipt'
    | 'ended'
  >;
  attenuateFor: (
    chat: ChatRow,
    run: CapturedRun,
    account: string,
    request: DelegationRequest,
  ) => DelegatedAuthority;
  startHelperChat: (botId: string, account: string, task: string) => Promise<{ id: string }>;
  submit: Submit;
  stopTree: (chatId: string) => Promise<unknown>;
  stopEpochs: { get(chatId: string): number | undefined };
  accountOf: (chat: { id: string }) => string;
  isTaskRoot: (chat: ChatRow, rootRunId: string) => boolean;
  initiativeRoot: (rootRunId: string) => unknown;
  record: {
    deskOf(chatId: string): string | null | undefined;
    helperResult(desk: string | null | undefined, run: CapturedRun, result: object): unknown;
  };
  recording: (chatId: string, write: () => unknown) => unknown;
  savedInput: (chatId: string, run: RunRow) => Promise<string | null> | string | null;
  conversationGoals: Pick<ConversationGoals, 'forChat'>;
  currentModel: (chat: ChatRow) => { provider: string; id: string; name: string };
  trailOf: (chatId: string, rootRunId: string) => readonly TrailStep[];
  vault: { redactor(account: string): ((text: string) => string) | null | undefined };
};
export type HelperStartRequest = {
  brief: string;
  model: HelperModel;
  mode?: 'background' | 'inline';
  startedBy?: HelperStart;
};

const helperOf = (db: Store['db'], childChatId: string) =>
  (db
    .prepare(
      'SELECT h.rootRunId, r.chatId AS askingChatId FROM helper_runs h JOIN runs r ON r.id=h.parentRunId WHERE h.childChatId=?',
    )
    .get(childChatId) as { rootRunId: string; askingChatId: string } | undefined) ?? null;

export function helperRoot(db: Store['db'], childChatId: string): string | null {
  return helperOf(db, childChatId)?.rootRunId ?? null;
}

export function waitingHelper(
  db: Store['db'],
  {
    askingChatId,
    account,
    helperRunId,
  }: { askingChatId: string; account: string; helperRunId?: string },
): Pick<HelperRunRow, 'id' | 'childChatId' | 'modelJson'> | null {
  return (
    (db
      .prepare(
        `SELECT h.id, h.childChatId, h.modelJson FROM helper_runs h JOIN runs r ON r.id=h.parentRunId
         WHERE r.chatId=? AND h.requester=? AND h.status='blocked' AND h.mode<>'work_held'
         AND (?='' OR h.id=?) ORDER BY h.endedAt DESC, h.rowid DESC LIMIT 1`,
      )
      .get(askingChatId, account, helperRunId ?? '', helperRunId ?? '') as
      | Pick<HelperRunRow, 'id' | 'childChatId' | 'modelJson'>
      | undefined) ?? null
  );
}

export function createHelperStarts(deps: HelperStartDeps) {
  const {
    store,
    helpers,
    attenuateFor,
    startHelperChat,
    submit,
    stopTree,
    stopEpochs,
    accountOf,
    isTaskRoot,
    initiativeRoot,
    record,
    recording,
    savedInput,
    conversationGoals,
    currentModel,
    vault,
  } = deps;

  const helperChat = (chatId: string) => store.thread(chatId)?.kind === 'helper';

  function personChat(chatId: string): string {
    let id = chatId;
    for (let hop = 0; hop < 3 && helperChat(id); hop += 1) {
      const asking = helperOf(store.db, id)?.askingChatId;
      if (!asking) break;
      id = asking;
    }
    return id;
  }

  async function personWords(chatId: string): Promise<string[]> {
    const runs = store.db
      .prepare(
        `SELECT r.* FROM runs r JOIN run_origins o ON o.runId=r.id
        WHERE r.chatId=? AND r.id=r.rootRunId AND o.source='owner' AND o.words='person'
        ORDER BY r.created DESC, r.rowid DESC LIMIT ?`,
      )
      .all(chatId, PERSON_WORDS.messages) as RunRow[];
    const words: string[] = [];
    let used = 0;
    for (const run of runs) {
      const text = await savedInput(chatId, run);
      if (!text) continue;
      if (used + text.length > PERSON_WORDS.chars && words.length) break;
      words.unshift(text.slice(0, PERSON_WORDS.chars));
      used += text.length;
    }
    return words;
  }

  const authorityFor = (chat: ChatRow, run: CapturedRun, account: string) =>
    attenuateFor(chat, run, account, {
      kind: 'helper',
      exclude: helperChat(chat.id) ? NESTED_TOOLS : MAIN_BOT_TOOLS,
    });

  const stopPressed = (chat: ChatRow, capture: Capture) =>
    (stopEpochs.get(chat.id) || 0) !== capture.stopEpoch;
  const stopped = (chat: ChatRow, capture: Capture) =>
    store.run(chat.id)?.id !== capture.run.id || stopPressed(chat, capture);

  async function start(
    { brief, model, mode = 'background', startedBy = 'bot' }: HelperStartRequest,
    chat: ChatRow,
    bot: BotRow,
    capture: Capture,
    context: Context,
  ) {
    const rootRunId = helperRoot(store.db, chat.id) ?? capture.run.rootRunId;
    if (!helpers.hasRoom(rootRunId)) return null;
    const account = accountOf(chat);
    const background = mode === 'background' && isTaskRoot(chat, capture.run.rootRunId);
    const authority = authorityFor(chat, capture.run, account);
    const trail = redactDeep(
      deps.trailOf(chat.id, capture.run.rootRunId),
      vault.redactor(account),
    ) as TrailStep[];
    const prompt = helperPrompt({
      words: await personWords(personChat(chat.id)),
      brief,
      trail,
      checklist: conversationGoals.forChat(personChat(chat.id), account)?.items ?? null,
    });
    const thread = await startHelperChat(bot.id, account, brief);
    const requestId = `helper-${capture.run.id}-${createHash('sha256').update(brief).digest('hex').slice(0, 12)}`;
    const helperRunId = helpers.open({
      childChatId: thread.id,
      deskChatId: record.deskOf(chat.id) ?? chat.id,
      parentRunId: capture.run.id,
      rootRunId,
      goal: brief,
      requester: account,
      mode: background ? 'background' : 'inline',
      authority,
      model,
      startedBy,
    });
    let submission: Submission;
    try {
      if (stopped(chat, capture))
        throw new Error('This request stopped before the helper started. Nothing was done.');
      submission = await submit(thread.id, prompt, requestId, null, {
        source: 'helper',
        account,
        labelsOf: capture.run.rootRunId,
        model: { provider: model.provider, model: model.model },
        workParentRunId: capture.run.id,
      });
    } catch (error) {
      await stopTree(thread.id).catch(() => {});
      helpers.settle(
        thread.id,
        store.latestRun(thread.id)?.status ?? (stopped(chat, capture) ? 'cancelled' : 'refused'),
      );
      throw error;
    }
    helpers.trim();
    if (background)
      return {
        status: 'started',
        helperRunId,
        model: model.name,
        notice: `The helper works on ${model.name} in the background. Its report comes back to this conversation by itself when it ends. Do not wait for it, poll it or do the same work; tell the person in one short line what you handed over.`,
      };
    try {
      await submission.wait(context);
      while (!helpers.ended(thread.id))
        await delay(NEXT_SLICE_POLL_MS, undefined, { signal: context.abortSignal });
    } catch (error) {
      if (!stopPressed(chat, capture)) {
        if (isTaskRoot(chat, capture.run.rootRunId)) {
          try {
            helpers.continueInBackground(thread.id);
          } catch {}
        } else await stopTree(thread.id).catch(() => {});
      }
      throw error;
    }
    const report = helpers.forChat(thread.id);
    helpers.receipt(helperRunId, { chatId: chat.id, result: 'delivered' });
    const row = store.db
      .prepare('SELECT trailJson FROM helper_runs WHERE id=?')
      .get(helperRunId) as Pick<HelperRunRow, 'trailJson'> | undefined;
    const done = row ? trailOf(row) : [];
    if (report && record.deskOf(chat.id))
      recording(chat.id, () =>
        record.helperResult(record.deskOf(chat.id), capture.run, {
          requestId,
          task: brief,
          ...report,
        }),
      );
    if (!report)
      return {
        status: 'no_report',
        helperRunId,
        model: model.name,
        trail: done,
        notice:
          'The helper finished without a report. Read its trail; do the work yourself or start a new helper with a narrower task or a stronger model.',
      };
    return { ...report, helperRunId, model: model.name, trail: done, notice: reportNotice(report) };
  }

  const mayHandOff = (chat: ChatRow, rootRunId: string) =>
    !helperChat(chat.id) &&
    (isTaskRoot(chat, rootRunId) || (!!chat.parentId && !initiativeRoot(rootRunId)));

  const handedOver = (rootRunId: string) =>
    !!store.db
      .prepare("SELECT 1 FROM helper_runs WHERE rootRunId=? AND startedBy='stall' LIMIT 1")
      .get(rootRunId);

  async function handOff(
    stuck: Stuck,
    chat: ChatRow,
    bot: BotRow,
    capture: Capture,
    context: Context,
  ) {
    const rootRunId = capture.run.rootRunId;
    if (!mayHandOff(chat, rootRunId) || handedOver(rootRunId)) return null;
    const running = currentModel(chat);
    const model = { provider: running.provider, model: running.id, name: running.name };
    const result = await start(
      { brief: stuck.brief, model, startedBy: 'stall' },
      chat,
      bot,
      capture,
      context,
    );
    if (!result) return null;
    return {
      ...result,
      status: result.status === 'started' ? 'handed_over' : result.status,
      notice: `${stuck.why}. A fresh helper on ${model.name} took the job over with the person's words and your steps so far, without your conversation. ${result.notice}`,
    };
  }

  async function resume(
    row: Pick<HelperRunRow, 'id' | 'childChatId' | 'modelJson'>,
    message: string,
    chat: ChatRow,
    capture: Capture,
  ) {
    const account = accountOf(chat);
    const model = modelOf(row);
    if (stopped(chat, capture))
      throw new Error('This request stopped before the answer was passed on. Nothing was sent.');
    const resumed = helpers.resume(row.id, {
      parentRunId: capture.run.id,
      rootRunId: capture.run.rootRunId,
      authority: authorityFor(chat, capture.run, account),
      now: Date.now(),
    });
    if (!resumed)
      throw new Error(
        'That helper is not waiting for an answer, so nothing was passed on. Carry on yourself.',
      );
    const requestId = `helper-answer-${capture.run.id}-${createHash('sha256').update(message).digest('hex').slice(0, 12)}`;
    try {
      await submit(row.childChatId, helperAnswer(message), requestId, null, {
        source: 'helper',
        account,
        labelsOf: capture.run.rootRunId,
        workParentRunId: capture.run.id,
        model: model
          ? { provider: model.provider, model: model.model }
          : { provider: currentModel(chat).provider, model: currentModel(chat).id },
      });
    } catch (error) {
      await stopTree(row.childChatId).catch(() => {});
      helpers.settle(row.childChatId, store.latestRun(row.childChatId)?.status ?? 'refused');
      throw error;
    }
    return {
      status: 'passed_on',
      helperRunId: row.id,
      notice:
        "The helper has the person's answer and carries on. Its report comes back to this conversation by itself; do not repeat its work.",
    };
  }

  return { start, handOff, resume };
}

export type HelperStarts = ReturnType<typeof createHelperStarts>;
