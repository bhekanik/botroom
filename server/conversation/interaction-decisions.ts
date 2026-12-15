import { required } from '../access/index.ts';
import type { QuestionMetadata } from './question-metadata.ts';

export type AskedQuestion = { question: string; options: string[] } & QuestionMetadata;
export type SetupQuestion = AskedQuestion & { key: string };
export type IntentQuestionStatus = keyof typeof INTENT_QUESTION_TRANSITIONS;
export type IntentQuestionRow = {
  id: string;
  chatId: string;
  requestKey: string;
  fingerprint: string;
  runId: string;
  rootRunId: string;
  deadline: number;
  principals: string;
  responsibilityRevision: number;
  payload: string;
  answers: string;
  step: number;
  revision: number;
  status: string;
  created: number;
};
export type IntentQuestionView = Omit<
  IntentQuestionRow,
  'deadline' | 'payload' | 'principals' | 'answers'
> & {
  deadline: null;
  payload: undefined;
  principals: undefined;
  questions: AskedQuestion[];
  answers: string[];
  question: AskedQuestion | null;
  delivery: string | null | undefined;
};
export type IntentDecision =
  | { disposition: 'applied'; step: number; status: string | null; answers: string[] }
  | { disposition: 'refused'; reason: 'closed' | 'unknown_action' };
export type OnboardingRow = {
  botId: string;
  introChatId: string | null;
  editorChatId: string | null;
  status: string;
  step: number;
  revision: number;
  baseRevision: number;
  base: string;
  answers: string;
  questions: string;
};
export type SetupView = Omit<OnboardingRow, 'answers' | 'questions'> & {
  answers: Record<string, string>;
  questions: SetupQuestion[];
  question: SetupQuestion | null;
  introduction: string;
  brief: string;
  currentResponsibility: string;
  currentRevision: number;
  conflict: boolean;
};
export type SetupInput = {
  botId?: unknown;
  chatId: string;
  expectedRevision?: unknown;
  action: string;
  answer?: unknown;
  expectedResponsibilityRevision?: unknown;
};
export type SetupDecision =
  | {
      disposition: 'applied';
      effect: 'save' | null;
      step: number;
      status: string | null;
      base: string;
      baseRevision: number;
      answers: Record<string, string>;
    }
  | { disposition: 'refused'; message: string };
export type QuestionInput = {
  id: string;
  chatId?: unknown;
  fingerprint?: unknown;
  expectedRevision?: unknown;
  action?: unknown;
  answer?: unknown;
};
export type InteractionPreferences = {
  revision(key: string): number;
  change(
    input: {
      botId: string;
      chatId: string;
      setting: 'responsibility';
      value: string;
      expectedRevision: number;
    },
    actor: string,
  ): { revision: number };
};
export type InteractionPolicy =
  | { decide(request: { action: string; resource: string }, bots: string[]): { decision: string } }
  | null
  | undefined;
export type InteractionContinuations = {
  cancelSubmittingExternal(kind: 'intent', id: string): unknown;
  cancelExternal(kind: 'intent', id: string): unknown;
};

export const setupQuestions: Array<SetupQuestion & { named?: (name: string) => string }> = [
  {
    key: 'job',
    question: 'What should my main job be?',
    named: (name) => `What should ${name} focus on first?`,
    options: [
      'Research a topic and compare evidence',
      'Help plan and organize work',
      'Write and improve drafts',
    ],
  },
  {
    key: 'output',
    question: 'What would a useful result look like?',
    options: ['A concise summary with sources', 'An actionable checklist', 'A draft I can edit'],
  },
  {
    key: 'boundaries',
    question: 'Any preferences or boundaries I should remember?',
    options: [
      'Keep it brief; flag uncertainty',
      'Ask before making assumptions',
      'Explain important trade-offs',
    ],
  },
];

export const INTENT_QUESTION_TRANSITIONS = Object.freeze({
  pending: Object.freeze({
    answer: 'pending',
    finish: 'answered',
    back: 'pending',
    cancel: 'cancelled',
    stop: 'cancelled',
    runCancelled: 'cancelled',
    invalidate: 'invalidated',
  }),
  answered: Object.freeze({
    stop: 'cancelled',
    runCancelled: 'cancelled',
    invalidate: 'invalidated',
  }),
  cancelled: Object.freeze({}),
  invalidated: Object.freeze({}),
  expired: Object.freeze({}),
});
export function intentQuestionNext(status: string, event: string): IntentQuestionStatus | null {
  const row: Readonly<Record<string, IntentQuestionStatus>> | null = Object.hasOwn(
    INTENT_QUESTION_TRANSITIONS,
    status,
  )
    ? INTENT_QUESTION_TRANSITIONS[status as IntentQuestionStatus]
    : null;
  return row && Object.hasOwn(row, event) ? row[event]! : null;
}
export const intentStopStatuses = Object.keys(INTENT_QUESTION_TRANSITIONS).filter(
  (status) => intentQuestionNext(status, 'stop') !== null,
);
export const intentQuestionReleasable = (status: string) => status === 'answered';
export function decideIntentQuestion(
  {
    status,
    step,
    answers,
    questions,
  }: Pick<IntentQuestionView, 'status' | 'step' | 'answers' | 'questions'>,
  event: { type: unknown; answer?: unknown },
): IntentDecision {
  if (status !== 'pending') return { disposition: 'refused', reason: 'closed' };
  if (event.type === 'answer') {
    const text = required(event.answer, 'Answer', 1000),
      next = step + 1,
      nextAnswers = [...answers];
    nextAnswers[step] = text;
    return {
      disposition: 'applied',
      step: next,
      status: intentQuestionNext(status, next === questions.length ? 'finish' : 'answer'),
      answers: nextAnswers,
    };
  }
  if (event.type === 'back')
    return {
      disposition: 'applied',
      step: Math.max(0, step - 1),
      status: intentQuestionNext(status, 'back'),
      answers: [...answers],
    };
  if (event.type === 'cancel')
    return {
      disposition: 'applied',
      step,
      status: intentQuestionNext(status, 'cancel'),
      answers: [...answers],
    };
  return { disposition: 'refused', reason: 'unknown_action' };
}

const SETUP_STATUSES = Object.freeze(['active', 'paused', 'saved', 'available']);
export const SETUP_TRANSITIONS = Object.freeze({
  answer: Object.freeze({ from: ['active'], to: 'active' }),
  skip: Object.freeze({ from: ['active'], to: 'active' }),
  back: Object.freeze({ from: SETUP_STATUSES, to: 'active' }),
  pause: Object.freeze({ from: SETUP_STATUSES, to: 'paused' }),
  resume: Object.freeze({ from: SETUP_STATUSES, to: 'active' }),
  edit: Object.freeze({ from: SETUP_STATUSES, to: 'active' }),
  reconcile: Object.freeze({ from: SETUP_STATUSES, to: 'active' }),
  save: Object.freeze({ from: SETUP_STATUSES, to: 'saved' }),
});
function setupNext(status: string, action: string): string | null {
  const row = Object.hasOwn(SETUP_TRANSITIONS, action)
    ? SETUP_TRANSITIONS[action as keyof typeof SETUP_TRANSITIONS]
    : null;
  return row && row.from.includes(status) ? row.to : null;
}
export function decideSetup(row: SetupView, input: SetupInput): SetupDecision {
  let { step, base, baseRevision } = row;
  const answers = { ...row.answers };
  const refuse = (message: string): SetupDecision => ({ disposition: 'refused', message });
  if (!Object.hasOwn(SETUP_TRANSITIONS, input.action)) return refuse('Unknown setup action.');
  const status = setupNext(row.status, input.action);
  if (input.action === 'answer') {
    if (status === null || !row.question)
      return refuse('Resume a setup question before answering.');
    answers[row.question.key] = required(input.answer, 'Setup answer', 1000);
    step++;
  } else if (input.action === 'skip') {
    if (status === null || !row.question) return refuse('No setup step to skip.');
    delete answers[row.question.key];
    step++;
  } else if (status === null)
    return refuse('Setup is in an unknown state. Refresh before editing; your draft is retained.');
  else if (input.action === 'back') step = Math.max(0, step - 1);
  else if (input.action === 'edit') step = 0;
  else if (input.action === 'reconcile') {
    if (input.expectedResponsibilityRevision !== row.currentRevision)
      return refuse('Responsibility changed again. Review the current brief.');
    base = row.currentResponsibility;
    baseRevision = row.currentRevision;
  } else if (input.action === 'save') {
    if (row.conflict)
      return refuse(
        'Responsibility revision changed. Answers are retained; review and reconcile the newer brief first.',
      );
    return { disposition: 'applied', effect: 'save', step, status, base, baseRevision, answers };
  }
  return { disposition: 'applied', effect: null, step, status, base, baseRevision, answers };
}
