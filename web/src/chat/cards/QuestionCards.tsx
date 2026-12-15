import { useSyncExternalStore } from 'react';
import type { OnboardingStep } from '../../../../contracts/generated/api-types.generated.ts';
import {
  answerQuestion,
  stepOnboarding,
  shortTime,
  answerKey,
  drafts,
  type IntentQuestion,
  type Onboarding,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import { SHORTCUTS, isComposing, ariaKeys } from '@/shortcuts';
import {
  CardRecord,
  DecisionCard,
  ExactBlock,
  HELD_REASON,
  useDecision,
  useDecisionsHeld,
  type CardAction,
} from '@/decision-cards';

function useDraft(key: string, fallback: string): [string, (value: string) => void] {
  useSyncExternalStore(drafts.subscribe, drafts.snapshot);
  return [drafts.has(key) ? drafts.get(key) : fallback, (value) => drafts.set(key, value)];
}

function AnswerField({
  id,
  question,
  options,
  value,
  onChange,
}: {
  id: string;
  question: string;
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="mt-2 flex flex-col gap-2.5">
      {options.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Suggested answers">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => onChange(option)}
              aria-pressed={value === option}
              className="min-h-8 rounded-full border border-input px-3 py-1 text-left text-sm text-foreground transition-colors duration-[120ms] hover:bg-accent aria-pressed:border-ring aria-pressed:bg-accent"
            >
              {option}
            </button>
          ))}
        </div>
      )}
      <label htmlFor={`answer-${id}`} className="sr-only">
        {question} Your answer
      </label>
      <textarea
        id={`answer-${id}`}
        data-interaction-answer
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={1000}
        rows={2}
        required
        aria-keyshortcuts={ariaKeys(SHORTCUTS.saveAnswer.keys[0])}
        onKeyDown={(event) => {
          if (
            event.key === 'Enter' &&
            (event.metaKey || event.ctrlKey) &&
            !isComposing(event.nativeEvent)
          ) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        placeholder={options.length ? 'Or write your own answer' : 'Your answer'}
        className="min-h-16 resize-none rounded-[10px] border border-input bg-background px-3 py-2 text-base text-foreground outline-none placeholder:text-muted-foreground focus:border-ring focus-visible:ring-2 focus-visible:ring-ring/60"
      />
    </div>
  );
}

const CLOSED_QUESTION: Readonly<Record<string, string>> = {
  answered: 'You answered',
  cancelled: 'You cancelled the question',
  invalidated: 'Question no longer applies',
};

function IntentRecord({ card }: { card: IntentQuestion }) {
  const { state } = useWorkspace();
  const answered = card.status === 'answered';
  return (
    <CardRecord
      id={`intent-${card.id}`}
      verb={CLOSED_QUESTION[card.status] ?? 'Question expired'}
      what={answered ? card.answers.join(' · ') : ''}
      time={shortTime(card.created, state.settings.timezone)}
      tone={answered ? 'done' : 'declined'}
      {...(answered && ['pending', 'submitting'].includes(card.delivery ?? '')
        ? { detail: 'Waiting to continue the original task.' }
        : {})}
    />
  );
}

function intentActions(
  step: number,
  busy: boolean,
  update: (action: 'back' | 'cancel') => void,
  submit: () => void,
): CardAction[] {
  const back: CardAction = {
    label: 'Back',
    tone: 'secondary',
    disabled: busy,
    onClick: () => update('back'),
  };
  return [
    { label: 'Cancel question', tone: 'quiet', disabled: busy, onClick: () => update('cancel') },
    ...(step > 0 ? [back] : []),
    { label: 'Save answer', tone: 'primary', type: 'submit', disabled: busy, onClick: submit },
  ];
}

function intentEyebrow(card: IntentQuestion, botName: string) {
  const asks = `${botName} needs an answer`;
  return card.questions.length > 1
    ? `${asks} · Question ${card.step + 1} of ${card.questions.length}`
    : asks;
}

export function IntentCard({ card }: { card: IntentQuestion }) {
  const { state, bot } = useWorkspace();
  const decision = useDecision(`intent-${card.id}`);
  const key = answerKey('intent', card.id, card.step);
  const [answer, setAnswer] = useDraft(key, card.answers[card.step] ?? '');
  if (card.status !== 'pending') return <IntentRecord card={card} />;
  const update = (action: 'answer' | 'back' | 'cancel', value?: string) =>
    void decision.run(async () => {
      await answerQuestion(card.chatId, card.id, {
        fingerprint: card.fingerprint,
        expectedRevision: card.revision,
        action,
        ...(value !== undefined ? { answer: value } : {}),
      });
      if (action === 'answer') drafts.delete(key);
    });
  const submit = () => {
    if (answer.trim()) update('answer', answer);
    else decision.setProblem('Choose a suggestion or write an answer.');
  };
  const question = card.question?.question;
  const options = card.question?.options ?? [];
  return (
    <DecisionCard
      id={`intent-${card.id}`}
      botId={bot!.id}
      form
      onSubmit={submit}
      eyebrow={intentEyebrow(card, bot!.name)}
      time={shortTime(card.created, state.settings.timezone)}
      title={question ?? 'A question about your task'}
      request={{
        instruction: options.length
          ? 'Choose a suggestion or enter your own answer below.'
          : 'Enter your answer below.',
      }}
      problem={decision.problem}
      actions={intentActions(card.step, decision.busy, update, submit)}
    >
      <AnswerField
        id={card.id}
        question={question ?? ''}
        options={options}
        value={answer}
        onChange={setAnswer}
      />
      <p className="text-xs">Your answer doesn’t change permissions.</p>
    </DecisionCard>
  );
}

export function SetupCard({ setup }: { setup: Onboarding }) {
  const { bot, chatId } = useWorkspace();
  const decision = useDecision(`setup-${setup.botId}`);
  const held = useDecisionsHeld();
  const key = answerKey('setup', setup.botId, setup.step);
  const [answer, setAnswer] = useDraft(
    key,
    setup.question ? (setup.answers[setup.question.key ?? ''] ?? '') : '',
  );
  const send = (
    action: OnboardingStep['action'],
    value?: string,
    extra: { expectedResponsibilityRevision?: number } = {},
  ) =>
    decision.run(async () => {
      await stepOnboarding(chatId!, {
        botId: setup.botId,
        expectedRevision: setup.revision,
        action,
        ...(value !== undefined ? { answer: value } : {}),
        ...extra,
      });
      if (action === 'answer' || action === 'skip') drafts.delete(key);
    });
  const name = bot!.name;
  if (setup.question) {
    const submit = () => {
      if (answer.trim()) void send('answer', answer);
      else decision.setProblem('Choose a suggestion or write an answer.');
    };
    return (
      <DecisionCard
        id="setup"
        botId={bot!.id}
        form
        onSubmit={submit}
        eyebrow={name}
        title={setup.question.question}
        problem={decision.problem}
        exactLabel="About this setup"
        exact={
          <>
            {setup.introChatId === chatId && (
              <p className="mb-2 text-sm text-muted-foreground">{setup.introduction}</p>
            )}
            <ExactBlock>{setup.brief}</ExactBlock>
          </>
        }
        inlineActions
        actions={[
          ...(setup.step > 0
            ? [
                {
                  label: 'Back',
                  tone: 'secondary' as const,
                  disabled: decision.busy,
                  onClick: () => void send('back'),
                },
              ]
            : []),
          {
            label: 'Skip question',
            tone: 'secondary',
            disabled: decision.busy,
            onClick: () => void send('skip'),
          },
          {
            label: 'Continue',
            tone: 'primary',
            type: 'submit',
            disabled: decision.busy,
            onClick: submit,
          },
        ]}
      >
        <AnswerField
          id={`setup-${setup.botId}`}
          question={setup.question.question}
          options={setup.question.options}
          value={answer}
          onChange={setAnswer}
        />
        <p className="text-xs">
          Optional. You can just chat instead.{' '}
          <button
            type="button"
            disabled={decision.busy || held}
            title={held ? HELD_REASON : undefined}
            onClick={() => void send('pause')}
            className="text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground disabled:opacity-50"
          >
            Skip setup
          </button>
        </p>
      </DecisionCard>
    );
  }
  return (
    <DecisionCard
      id="setup"
      botId={bot!.id}
      eyebrow={`Set up ${name} · Review`}
      title="Save this job brief?"
      problem={decision.problem}
      inlineActions
      actions={[
        {
          label: 'Start without saving',
          tone: 'quiet',
          disabled: decision.busy,
          onClick: () => void send('pause'),
        },
        {
          label: 'Back',
          tone: 'secondary',
          disabled: decision.busy,
          onClick: () => void send('back'),
        },
        setup.conflict
          ? {
              label: 'Keep newer brief and combine',
              tone: 'primary',
              disabled: decision.busy,
              onClick: () =>
                void send('reconcile', undefined, {
                  expectedResponsibilityRevision: setup.currentRevision,
                }),
            }
          : {
              label: 'Save & start',
              tone: 'primary',
              disabled: decision.busy,
              onClick: () => void send('save'),
            },
      ]}
    >
      <ExactBlock>{setup.brief}</ExactBlock>
      {setup.conflict && (
        <div role="alert" className="flex flex-col gap-2">
          <p className="text-sm text-foreground">
            A newer job brief exists. Your answers are kept and can’t overwrite it.
          </p>
          <ExactBlock>{setup.currentResponsibility}</ExactBlock>
        </div>
      )}
    </DecisionCard>
  );
}
