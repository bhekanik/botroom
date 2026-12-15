import { randomUUID, createHash } from 'node:crypto';
import { required } from '../access/index.ts';
import { questionMetadata } from './question-metadata.ts';
import {
  setupQuestions,
  decideSetup,
  decideIntentQuestion,
  intentQuestionNext,
  intentStopStatuses,
  intentQuestionReleasable,
} from './interaction-decisions.ts';
import type {
  AskedQuestion,
  SetupQuestion,
  IntentQuestionRow,
  IntentQuestionView,
  OnboardingRow,
  SetupView,
  SetupInput,
  QuestionInput,
  InteractionPreferences,
  InteractionPolicy,
  InteractionContinuations,
} from './interaction-decisions.ts';
export {
  INTENT_QUESTION_TRANSITIONS,
  SETUP_TRANSITIONS,
  intentQuestionReleasable,
} from './interaction-decisions.ts';
export type {
  AskedQuestion,
  IntentQuestionStatus,
  IntentQuestionView,
  SetupView,
  SetupInput,
  QuestionInput,
} from './interaction-decisions.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { BotRow, ChatRow, RunRow, Store } from '../store/index.ts';

function object(value: object | null | undefined, keys: string[]) {
  if (
    !value ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new Error('Unsupported interaction fields.');
}
function revision(value: unknown) {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    throw new Error('An interaction revision is required.');
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export class Interactions {
  declare store: Pick<Store, 'db' | 'bot' | 'chat'>;
  declare db: DatabaseSync;
  declare preferences: InteractionPreferences;
  declare policy: InteractionPolicy;
  declare continuations?: InteractionContinuations;
  constructor(
    store: Pick<Store, 'db' | 'bot' | 'chat'>,
    preferences: InteractionPreferences,
    policy?: InteractionPolicy,
  ) {
    this.store = store;
    this.db = store.db;
    this.preferences = preferences;
    this.policy = policy;
    this.db.exec(`CREATE TABLE IF NOT EXISTS bot_onboarding (
      botId TEXT PRIMARY KEY, introChatId TEXT, editorChatId TEXT, status TEXT NOT NULL, step INTEGER NOT NULL,
      revision INTEGER NOT NULL, baseRevision INTEGER NOT NULL, base TEXT NOT NULL, answers TEXT NOT NULL, questions TEXT NOT NULL
    ); CREATE TABLE IF NOT EXISTS intent_questions (
      id TEXT PRIMARY KEY, chatId TEXT NOT NULL, requestKey TEXT UNIQUE NOT NULL, fingerprint TEXT NOT NULL,
      runId TEXT NOT NULL, rootRunId TEXT NOT NULL, deadline INTEGER NOT NULL, principals TEXT NOT NULL,
      responsibilityRevision INTEGER NOT NULL, payload TEXT NOT NULL, answers TEXT NOT NULL,
      step INTEGER NOT NULL, revision INTEGER NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL
    ); CREATE INDEX IF NOT EXISTS intent_questions_pending ON intent_questions(created) WHERE status='pending'`);
  }
  initialize(
    bot: Pick<BotRow, 'id' | 'name'>,
    description = '',
    { status = 'active' }: { status?: 'active' | 'available' } = {},
  ) {
    const questions = setupQuestions
      .filter(
        (q) =>
          !(
            description &&
            (q.key === 'job' ||
              (q.key === 'output' &&
                /\b(summary|summaries|notes|report|draft|checklist|bullet|output)\b/i.test(
                  description,
                )))
          ),
      )
      .map(({ named, ...q }) => (named ? { ...q, question: named(bot.name) } : q));
    this.db
      .prepare(`INSERT INTO bot_onboarding(botId,introChatId,status,step,revision,baseRevision,base,answers,questions)
      VALUES (?,NULL,?,0,0,?,?,?,?)`)
      .run(
        bot.id,
        status,
        this.preferences.revision(`responsibility:${bot.id}`),
        description,
        '{}',
        JSON.stringify(questions),
      );
  }
  attach(chat: Pick<ChatRow, 'id' | 'botId' | 'parentId'>) {
    if (!chat.parentId)
      this.db
        .prepare(
          'UPDATE bot_onboarding SET introChatId=?,editorChatId=? WHERE botId=? AND introChatId IS NULL',
        )
        .run(chat.id, chat.id, chat.botId);
  }
  setup(botId: string): SetupView | null {
    const row = this.db.prepare('SELECT * FROM bot_onboarding WHERE botId=?').get(botId) as
      | OnboardingRow
      | undefined;
    if (!row) return null;
    const bot = this.store.bot(botId);
    const answers = JSON.parse(row.answers) as Record<string, string>;
    const questions = JSON.parse(row.questions) as SetupQuestion[];
    const currentRevision = this.preferences.revision(`responsibility:${botId}`);
    const parts = [
      row.base,
      ...setupQuestions
        .filter((q) => answers[q.key])
        .map(
          (q) =>
            `${q.key === 'job' ? 'Job' : q.key === 'output' ? 'Useful output' : 'Preferences and boundaries'}: ${answers[q.key]}`,
        ),
    ].filter(Boolean);
    const specialty = /research/i.test(bot.name)
      ? 'research and comparing evidence'
      : /writ|editor/i.test(bot.name)
        ? 'drafting and editing'
        : /plan|organiz/i.test(bot.name)
          ? 'planning and organizing work'
          : `work related to “${bot.name}”`;
    return {
      ...row,
      answers,
      questions,
      question: questions[row.step] || null,
      introduction: `I'm ${bot.name}. ${row.base ? 'Your description gives me a tentative job to build on.' : `My tentative role is helping with ${specialty}; you can define a different job.`} This setup changes no access or permissions.`,
      brief: parts.join('\n') || bot.instructions,
      currentResponsibility: bot.instructions,
      currentRevision,
      conflict: currentRevision !== row.baseRevision,
    };
  }
  updateSetup(input: SetupInput): SetupView | null {
    object(input, [
      'botId',
      'chatId',
      'expectedRevision',
      'action',
      'answer',
      'expectedResponsibilityRevision',
    ]);
    revision(input.expectedRevision);
    const chat = this.store.chat(input.chatId);
    if (chat.botId !== input.botId || chat.parentId)
      throw new Error('Edit setup in a direct conversation with this bot.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.setup(chat.botId);
      if (!row || row.revision !== input.expectedRevision)
        throw new Error('Setup revision changed. Refresh before editing; your draft is retained.');
      if (input.action === 'reconcile') revision(input.expectedResponsibilityRevision);
      const decision = decideSetup(row, input);
      if (decision.disposition === 'refused') throw new Error(decision.message);
      let { baseRevision } = decision;
      const { step, status, base, answers } = decision;
      if (decision.effect === 'save')
        baseRevision = this.preferences.change(
          {
            botId: chat.botId,
            chatId: chat.id,
            setting: 'responsibility',
            value: row.brief,
            expectedRevision: baseRevision,
          },
          'human_setup',
        ).revision;
      this.db
        .prepare(
          'UPDATE bot_onboarding SET step=?,status=?,base=?,baseRevision=?,answers=?,editorChatId=?,revision=revision+1 WHERE botId=?',
        )
        .run(step, status, base, baseRevision, JSON.stringify(answers), chat.id, chat.botId);
      this.db.exec('COMMIT');
      return this.setup(chat.botId);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  validateQuestions(
    input: { questions?: unknown; kind?: unknown; tried?: unknown },
    legacy = false,
  ): AskedQuestion[] {
    object(input, ['questions', 'kind', 'tried']);
    const metadata = questionMetadata(input);
    if (
      !Array.isArray(input.questions) ||
      input.questions.length < 1 ||
      input.questions.length > (legacy ? 3 : 1)
    )
      throw new Error('Ask one short question, then wait for the answer before following up.');
    return input.questions.map((q: { question?: unknown; options?: unknown }) => {
      object(q, ['question', 'options']);
      if (!Array.isArray(q.options) || q.options.length > (legacy ? 5 : 3))
        throw new Error('Offer at most three short suggestions, or none for a free-text answer.');
      return {
        question: required(q.question, 'Question', 500),
        options: q.options.map((option: unknown) => required(option, 'Suggested answer', 200)),
        ...metadata,
      };
    });
  }
  request(
    input: { questions?: unknown; kind?: unknown; tried?: unknown },
    chatId: string,
    taskId: unknown,
    run: Pick<RunRow, 'id' | 'chatId' | 'rootRunId' | 'deadline'> | null | undefined,
  ): IntentQuestionView {
    const chat = this.store.chat(chatId);
    if (!run || run.chatId !== chatId || run.deadline <= Date.now())
      throw new Error('An active original request is required.');
    const requestKey = `${chatId}:${required(taskId, 'Tool task', 200)}`;
    const prior = this.db
      .prepare('SELECT id,fingerprint FROM intent_questions WHERE requestKey=?')
      .get(requestKey) as Pick<IntentQuestionRow, 'id' | 'fingerprint'> | undefined;
    const questions = this.validateQuestions(input, !!prior);
    const payload = JSON.stringify(questions);
    const fingerprint = hash({
      chatId,
      payload,
      runId: run.id,
      rootRunId: run.rootRunId,
      deadline: run.deadline,
    });
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new Error('Changed question input cannot replay an existing card.');
      return this.question(prior.id)!;
    }
    this.authorize(chat);
    if (this.list(chatId).some((card) => card.status === 'pending'))
      throw new Error('Wait for the current answer before asking a follow-up.');
    const id = randomUUID();
    this.db
      .prepare(`INSERT INTO intent_questions(id,chatId,requestKey,fingerprint,runId,rootRunId,deadline,principals,responsibilityRevision,payload,answers,step,revision,status,created)
      VALUES (?,?,?,?,?,?,?,?,?,?,'[]',0,0,'pending',?)`)
      .run(
        id,
        chatId,
        requestKey,
        fingerprint,
        run.id,
        run.rootRunId,
        run.deadline,
        JSON.stringify([...chat.lineage, chat.botId]),
        this.preferences.revision(`responsibility:${chat.botId}`),
        payload,
        Date.now(),
      );
    return this.question(id)!;
  }
  authorize(chat: Pick<ChatRow, 'lineage' | 'botId'>) {
    if (
      this.policy?.decide({ action: 'inspect', resource: 'ask_user' }, [
        ...chat.lineage,
        chat.botId,
      ]).decision !== 'allow'
    )
      throw new Error('Intent questions are blocked by current policy.');
  }
  question(id: string): IntentQuestionView | null {
    const row = this.db.prepare('SELECT * FROM intent_questions WHERE id=?').get(id) as
      | IntentQuestionRow
      | undefined;
    if (!row) return null;
    const chat = this.store.chat(row.chatId);
    const original = this.db.prepare('SELECT status FROM runs WHERE id=?').get(row.runId) as
      | { status: string }
      | undefined;
    let invalid: 'cancelled' | 'invalidated' | null = null;
    if (!original || original.status === 'cancelled') invalid = 'cancelled';
    else if (
      row.principals !== JSON.stringify([...chat.lineage, chat.botId]) ||
      row.responsibilityRevision !== this.preferences.revision(`responsibility:${chat.botId}`)
    )
      invalid = 'invalidated';
    else {
      try {
        this.authorize(chat);
      } catch {
        invalid = 'invalidated';
      }
    }
    const closed =
      invalid &&
      intentQuestionNext(row.status, invalid === 'cancelled' ? 'runCancelled' : 'invalidate');
    if (closed) {
      this.db.prepare('UPDATE intent_questions SET status=? WHERE id=?').run(closed, id);
      row.status = closed;
      this.continuations?.cancelSubmittingExternal('intent', id);
    }
    const questions = JSON.parse(row.payload) as AskedQuestion[];
    const answers = JSON.parse(row.answers) as string[];
    const delivery = this.continuations
      ? (
          this.db
            .prepare(
              "SELECT status FROM action_continuations WHERE kind='intent' AND referenceId=?",
            )
            .get(id) as { status: string } | undefined
        )?.status
      : null;
    return {
      ...row,
      deadline: null,
      payload: undefined,
      principals: undefined,
      questions,
      answers,
      question: questions[row.step] || null,
      delivery,
    };
  }
  questionTexts(
    chatId: string | null | undefined,
  ): Array<{ created: number; status: 'question'; question: string }> {
    if (!chatId) return [];
    return (
      this.db
        .prepare(
          'SELECT created,payload FROM intent_questions WHERE chatId=? ORDER BY created DESC,rowid DESC LIMIT 50',
        )
        .all(chatId) as Array<Pick<IntentQuestionRow, 'created' | 'payload'>>
    ).flatMap((row) => {
      try {
        return (JSON.parse(row.payload) as AskedQuestion[]).map((q) => ({
          created: row.created,
          status: 'question' as const,
          question: q.question,
        }));
      } catch {
        return [];
      }
    });
  }
  list(chatId: string | null | undefined): IntentQuestionView[] {
    if (!chatId) return [];
    this.store.chat(chatId);
    return (
      this.db
        .prepare(
          "SELECT id FROM intent_questions WHERE chatId=? ORDER BY (status='pending') DESC,created DESC,rowid DESC LIMIT 50",
        )
        .all(chatId) as Array<{ id: string }>
    ).map((row) => this.question(row.id)!);
  }
  updateQuestion(input: QuestionInput): IntentQuestionView | null {
    object(input, ['id', 'chatId', 'fingerprint', 'expectedRevision', 'action', 'answer']);
    revision(input.expectedRevision);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.question(input.id);
      if (
        !row ||
        row.chatId !== input.chatId ||
        row.fingerprint !== input.fingerprint ||
        row.revision !== input.expectedRevision
      )
        throw new Error('Question is stale, changed, expired, stopped or already answered.');
      const decision = decideIntentQuestion(row, { type: input.action, answer: input.answer });
      if (decision.disposition === 'refused')
        throw new Error(
          row.status === 'invalidated'
            ? 'This question no longer applies. Its schedule, bot or rules changed after it was asked.'
            : decision.reason === 'closed'
              ? 'Question is stale, changed, expired, stopped or already answered.'
              : 'Unknown question action.',
        );
      const { step, status, answers } = decision;
      this.db
        .prepare(
          'UPDATE intent_questions SET step=?,status=?,answers=?,revision=revision+1 WHERE id=?',
        )
        .run(step, status, JSON.stringify(answers), row.id);
      if (input.action === 'cancel') this.continuations?.cancelExternal('intent', row.id);
      this.db.exec('COMMIT');
      return this.question(row.id);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  release(id: string, chatId: string) {
    const row = this.question(id);
    if (!row || row.chatId !== chatId || !intentQuestionReleasable(row.status))
      throw new Error('Intent answer is no longer eligible for the original task.');
    return {
      cardId: row.id,
      status: row.status,
      questions: row.questions.map((q) => q.question),
      answers: row.answers,
    };
  }
  closePending(chatId: string) {
    this.db
      .prepare("UPDATE intent_questions SET status=? WHERE chatId=? AND status='pending'")
      .run(intentQuestionNext('pending', 'invalidate'), chatId);
  }
  cancelChat(chatId: string) {
    this.db
      .prepare(
        `UPDATE intent_questions SET status=? WHERE chatId=? AND status IN (${intentStopStatuses.map(() => '?').join(',')})`,
      )
      .run(intentQuestionNext('pending', 'stop'), chatId, ...intentStopStatuses);
  }
}
