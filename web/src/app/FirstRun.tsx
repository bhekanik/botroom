import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowRight,
  CalendarCheck2,
  CheckSquare,
  Mail,
  Shuffle,
  SlidersHorizontal,
} from 'lucide-react';
import { cn } from '@/lib';
import { errorMessage } from '@/data';
import { OnboardingFrame } from '@/auth';
import { BODIES, BotFace, COLORS, EYE_STYLES, type FaceSpec } from '@/faces';
import { FaceEditor, usePreviewCycle } from '@/panel';
import { OnboardingProviders } from '@/settings';
import { useWorkspace } from '@/workspace-context';
import { DEFAULT_PA_TEMPLATE } from '../../../contracts/display/bot-library';
import { AccountMenu } from './AccountMenu';
import { BotLibraryPicker, InferredRolePanel } from './BotLibraryPicker';
import { createBotWithChat, createDefaultPa, newBotModel } from './create-bot';
import { NewBotModelNotice } from './NewBotModelNotice';
import { useBotDraft } from './use-bot-draft';

function randomFace(current: FaceSpec): FaceSpec {
  const nextBody = BODIES.filter((item) => item !== current.body);
  const nextColor = COLORS.filter((item) => item !== current.color);
  return {
    v: 1,
    body: nextBody[Math.floor(Math.random() * nextBody.length)] ?? current.body,
    color: nextColor[Math.floor(Math.random() * nextColor.length)] ?? current.color,
    eyes: EYE_STYLES[Math.floor(Math.random() * EYE_STYLES.length)] ?? current.eyes,
    eyeScale: 1,
  };
}

function ModelConnectStep() {
  return (
    <OnboardingFrame
      step="model"
      completedSteps={['account']}
      maxWidth="wide"
      topRight={<AccountMenu compact />}
    >
      <div className="flex flex-col items-center">
        <BotFace
          face={DEFAULT_PA_TEMPLATE.face}
          state="idle"
          size={104}
          greet
          label="PA, ready once you connect a model"
        />
        <h1 className="mt-5 text-center text-[26px] leading-tight font-semibold tracking-[-0.025em] text-balance">
          Connect a provider
        </h1>
        <p className="mt-2 max-w-md text-center text-base text-muted-foreground text-balance">
          Choose where your bots run. Once a model is ready, your Personal Assistant opens right
          away.
        </p>
        <div className="mt-6 w-full">
          <OnboardingProviders />
        </div>
      </div>
    </OnboardingFrame>
  );
}

function AutoSeedPaStep({
  error,
  onRetry,
  onPickManually,
}: {
  error: string;
  onRetry: () => void;
  onPickManually: () => void;
}) {
  return (
    <OnboardingFrame
      step="bot"
      completedSteps={['account', 'model']}
      maxWidth="wide"
      topRight={<AccountMenu compact />}
    >
      <div className="flex flex-col items-center text-center">
        <BotFace
          face={DEFAULT_PA_TEMPLATE.face}
          state={error ? 'idle' : 'thinking'}
          size={128}
          greet
          label="PA, getting ready"
        />
        <h1 className="mt-6 text-[26px] leading-tight font-semibold tracking-[-0.025em] text-balance">
          {error ? 'Could not start PA yet' : 'Setting up your Personal Assistant…'}
        </h1>
        <p className="mt-2 max-w-md text-base text-muted-foreground text-balance">
          {error ||
            'Tell PA what you’d like to get off your plate. You choose which apps to connect.'}
        </p>
        {!error && (
          <div className="mt-6 grid w-full max-w-lg grid-cols-1 gap-2.5 text-left sm:grid-cols-3">
            <div className="rounded-[12px] border border-border bg-card p-3">
              <Mail aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
              <p className="mt-2 text-xs font-medium text-foreground">Email</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                “Let me know if my train time changes.”
              </p>
            </div>
            <div className="rounded-[12px] border border-border bg-card p-3">
              <CalendarCheck2
                aria-hidden
                className="size-4 text-muted-foreground"
                strokeWidth={1.75}
              />
              <p className="mt-2 text-xs font-medium text-foreground">Calendar</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                “Do I have time to get to my next meeting?”
              </p>
            </div>
            <div className="rounded-[12px] border border-border bg-card p-3">
              <CheckSquare
                aria-hidden
                className="size-4 text-muted-foreground"
                strokeWidth={1.75}
              />
              <p className="mt-2 text-xs font-medium text-foreground">Follow-up</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                “Keep track of who still owes me a reply.”
              </p>
            </div>
          </div>
        )}
        {error && (
          <div className="mt-6 flex flex-wrap justify-center gap-2.5">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex h-10 items-center rounded-[10px] bg-primary px-5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={onPickManually}
              className="inline-flex h-10 items-center rounded-[10px] border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-accent"
            >
              Pick a bot manually
            </button>
          </div>
        )}
      </div>
    </OnboardingFrame>
  );
}

function PurposeSection({
  show,
  instructions,
  busy,
  preferredName,
  purposeField,
  onAdd,
  onChange,
}: {
  show: boolean;
  instructions: string;
  busy: boolean;
  preferredName: string | null;
  purposeField: RefObject<HTMLTextAreaElement | null>;
  onAdd: () => void;
  onChange: (value: string) => void;
}) {
  if (!show) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onAdd}
          disabled={busy}
          className="inline-flex h-10 items-center rounded-[8px] px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          Add what it’s for (optional)
        </button>
        {preferredName && (
          <span className="text-xs text-muted-foreground">Ready with {preferredName}</span>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="first-bot-purpose" className="text-sm font-medium text-foreground">
          What should it help with?{' '}
          <span className="font-normal text-muted-foreground">Optional</span>
        </label>
        {preferredName && (
          <span className="text-xs text-muted-foreground">Ready with {preferredName}</span>
        )}
      </div>
      <textarea
        id="first-bot-purpose"
        ref={purposeField}
        value={instructions}
        onChange={(e) => onChange(e.target.value)}
        maxLength={16000}
        rows={3}
        disabled={busy}
        placeholder="Describe its role, tone, or the errands you want it to handle…"
        className="min-h-20 resize-y rounded-[10px] border border-border bg-background px-3.5 py-2.5 text-sm leading-relaxed text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-foreground/55"
      />
    </div>
  );
}

function FirstBotHero({
  face,
  trimmedName,
  busy,
  editingFace,
  onToggleEdit,
  onShuffle,
}: {
  face: FaceSpec;
  trimmedName: string;
  busy: boolean;
  editingFace: boolean;
  onToggleEdit: () => void;
  onShuffle: () => void;
}) {
  const cycle = usePreviewCycle(editingFace);
  return (
    <>
      <BotFace
        face={face}
        state={busy ? 'thinking' : editingFace ? cycle : 'idle'}
        size={112}
        greet
        label={`${trimmedName || 'Your first bot'}, waiting to be named`}
      />
      <div className="mt-3 flex items-center gap-2" data-face-customize="">
        <button
          type="button"
          disabled={busy}
          onClick={onToggleEdit}
          className={cn(
            'inline-flex h-10 items-center gap-1.5 rounded-full border border-border px-3.5 text-sm font-medium transition-colors duration-[120ms] disabled:opacity-50',
            editingFace
              ? 'bg-secondary text-foreground'
              : 'bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          <SlidersHorizontal aria-hidden className="size-3.5" strokeWidth={1.75} />
          {editingFace ? 'Done customizing' : 'Customize look'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onShuffle}
          aria-label="Shuffle bot face"
          className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-sm font-medium text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          <Shuffle aria-hidden className="size-3.5" strokeWidth={1.75} />
          Shuffle
        </button>
      </div>
    </>
  );
}

function ManualFirstBotStep() {
  const { state, openChat, openBot, refresh } = useWorkspace();
  const existingNames = useMemo(() => state.bots.map((bot) => bot.name), [state.bots]);
  const draft = useBotDraft(existingNames);
  const [showPurpose, setShowPurpose] = useState(false);
  const [editingFace, setEditingFace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const creating = useRef(false);
  const purposeField = useRef<HTMLTextAreaElement>(null);
  const { preferred, ownModel } = newBotModel(state);

  const addPurpose = () => {
    flushSync(() => setShowPurpose(true));
    purposeField.current?.focus();
  };

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!draft.trimmedName || creating.current) return;
    creating.current = true;
    setBusy(true);
    setProblem('');
    try {
      const { bot, chat } = await createBotWithChat(state, {
        name: draft.trimmedName,
        instructions: draft.instructionsForCreate(),
        face: draft.face,
        templateId: draft.ignoredInference ? undefined : (draft.activeTemplate?.id ?? undefined),
        focusOptions: draft.ignoredInference ? undefined : draft.selectedFocuses,
        greet: true,
        firstRun: draft.activeTemplate?.id === 'pa',
      });
      await refresh();
      if (chat) openChat(bot.id, chat.id);
      else openBot(bot.id);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      creating.current = false;
      setBusy(false);
    }
  }

  const submitLabel = busy
    ? 'Creating…'
    : draft.trimmedName
      ? `Meet ${draft.trimmedName}`
      : 'Create bot';
  const preferredName = preferred && !ownModel ? preferred.name : null;

  return (
    <OnboardingFrame
      step="bot"
      completedSteps={['account', 'model']}
      maxWidth="wide"
      topRight={<AccountMenu compact />}
    >
      <div className="flex flex-col items-center">
        <FirstBotHero
          face={draft.face}
          trimmedName={draft.trimmedName}
          busy={busy}
          editingFace={editingFace}
          onToggleEdit={() => setEditingFace((prev) => !prev)}
          onShuffle={() => draft.setCustomFace(randomFace(draft.face))}
        />

        <h1 className="mt-5 text-center text-[26px] leading-tight font-semibold tracking-[-0.025em] text-balance">
          Who’s on your team?
        </h1>
        <p className="mt-2 max-w-md text-center text-base text-muted-foreground text-balance">
          Pick a ready-made colleague from the library or give your bot any name. You can refine or
          ignore its starting brief.
        </p>

        <div className="mt-6 w-full overflow-hidden rounded-[16px] border border-border bg-card shadow-card">
          {editingFace && (
            <div className="border-b border-border p-5">
              <FaceEditor
                value={draft.face}
                onChange={draft.setCustomFace}
                defaultFace={draft.defaultFace}
              />
            </div>
          )}

          <form className="flex flex-col gap-4 p-5" onSubmit={(event) => void create(event)}>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <input
                value={draft.name}
                onChange={(e) => draft.changeName(e.target.value)}
                maxLength={80}
                placeholder="PA, ButlerBot, Travel Planner…"
                aria-label="Bot name"
                autoComplete="off"
                disabled={busy}
                className="h-11 w-full min-w-0 rounded-[10px] border border-border bg-background px-3.5 text-base text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-foreground/55 sm:flex-1"
              />
              <button
                type="submit"
                data-primary-cta=""
                disabled={busy || !draft.trimmedName}
                className="inline-flex h-11 w-full shrink-0 items-center justify-center gap-2 rounded-[10px] bg-primary px-5 text-base font-medium text-primary-foreground transition-opacity duration-[120ms] hover:opacity-90 disabled:opacity-45 sm:w-auto"
              >
                {submitLabel}
                {!busy && <ArrowRight aria-hidden className="size-4" strokeWidth={2} />}
              </button>
            </div>

            {draft.trimmedName ? (
              <InferredRolePanel
                name={draft.trimmedName}
                inferred={draft.effectiveInferred}
                matchingTemplates={draft.matchingTemplates}
                selectedFocuses={draft.selectedFocuses}
                ignored={draft.ignoredInference}
                refining={draft.refining}
                disabled={busy}
                onToggleFocus={draft.toggleFocus}
                onIgnore={draft.ignoreSuggestions}
                onRestore={() => draft.setIgnoredInference(false)}
                onPickTemplate={(template) => draft.pickTemplate(template, true)}
              />
            ) : (
              <BotLibraryPicker
                existingNames={existingNames}
                selectedId={draft.selectedTemplateId}
                disabled={busy}
                onSelect={(template) => {
                  draft.pickTemplate(template);
                  draft.setInstructions(template.instructions);
                  setShowPurpose(true);
                  setProblem('');
                }}
                compact
              />
            )}

            <PurposeSection
              show={showPurpose}
              instructions={draft.instructions}
              busy={busy}
              preferredName={preferredName}
              purposeField={purposeField}
              onAdd={addPurpose}
              onChange={draft.setInstructions}
            />

            <NewBotModelNotice state={state} align="center" />
            {problem && (
              <p role="alert" className="text-center text-sm text-destructive">
                {problem}
              </p>
            )}
          </form>
        </div>
      </div>
    </OnboardingFrame>
  );
}

function StartPa({ onPickManually }: { onPickManually: () => void }) {
  const { state, openChat, openBot, refresh } = useWorkspace();
  const [error, setError] = useState('');
  const request = useRef<ReturnType<typeof createDefaultPa> | null>(null);
  const start = useEffectEvent(() => {
    request.current ??= createDefaultPa(state).catch((problem) => {
      request.current = null;
      throw problem;
    });
    return request.current;
  });
  const open = useEffectEvent(({ bot, chat }: Awaited<ReturnType<typeof createDefaultPa>>) => {
    if (chat) openChat(bot.id, chat.id);
    else openBot(bot.id);
  });

  useEffect(() => {
    if (error) return;
    let active = true;
    void start()
      .then(async (result) => {
        if (!active) return;
        await refresh();
        if (active) open(result);
      })
      .catch((problem) => {
        if (active) setError(errorMessage(problem));
      });
    return () => {
      active = false;
    };
  }, [error, refresh]);

  return (
    <AutoSeedPaStep error={error} onRetry={() => setError('')} onPickManually={onPickManually} />
  );
}

export function FirstRun() {
  const { state } = useWorkspace();
  const [manualChoice, setManualChoice] = useState(false);
  if (newBotModel(state).noModels) return <ModelConnectStep />;
  if (state.starterBotSeeded === false && !manualChoice) {
    const account = state.people.find((person) => person.you)?.key ?? state.attention?.context;
    return <StartPa key={account} onPickManually={() => setManualChoice(true)} />;
  }
  return <ManualFirstBotStep />;
}
