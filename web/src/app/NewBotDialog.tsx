import { useMemo, useRef, useState, type FormEvent } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { BotFace, type FaceSpec } from '@/faces';
import { FaceEditor, usePreviewCycle, faceApiSupported } from '@/panel';
import { errorMessage } from '@/data';
import { cn, useOnChange } from '@/lib';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useWorkspace } from '@/workspace-context';
import type { BotTemplate } from '../../../contracts/display/bot-library';
import { BotLibraryPicker, InferredRolePanel } from './BotLibraryPicker';
import { createBotWithChat, newBotModel } from './create-bot';
import { NewBotModelNotice } from './NewBotModelNotice';
import { useBotDraft } from './use-bot-draft';

function NewBotHeader({
  face,
  trimmedName,
  busy,
  editing,
  canFace,
  onToggleEdit,
}: {
  face: FaceSpec;
  trimmedName: string;
  busy: boolean;
  editing: boolean;
  canFace: boolean;
  onToggleEdit: () => void;
}) {
  const cycle = usePreviewCycle(editing);
  return (
    <div className="flex items-center gap-3.5 px-5 pt-5 pb-4 sm:px-6">
      <button
        type="button"
        disabled={!canFace || busy}
        onClick={onToggleEdit}
        aria-label={editing ? 'Done customizing face' : 'Change face'}
        className={cn(
          'shrink-0 rounded-[16px] p-1 transition-colors',
          canFace && 'hover:bg-accent/70',
        )}
      >
        <BotFace
          face={face}
          state={busy ? 'thinking' : cycle}
          size={56}
          label={`${trimmedName || 'New bot'}, preview`}
        />
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2 pr-9">
          <DialogTitle className="text-lg font-semibold">New bot</DialogTitle>
          {canFace && (
            <button
              type="button"
              disabled={busy}
              onClick={onToggleEdit}
              className={cn(
                'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border px-2.5 text-xs font-medium transition-colors disabled:opacity-50',
                editing
                  ? 'bg-secondary text-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              <SlidersHorizontal aria-hidden className="size-3" strokeWidth={1.75} />
              {editing ? 'Done' : 'Face'}
            </button>
          )}
        </div>
        <DialogDescription className="mt-0.5 pr-6 text-sm text-muted-foreground">
          Start from a ready-made bot or name your own.
        </DialogDescription>
      </div>
    </div>
  );
}

function DialogInstructionsArea({
  show,
  hasDraft,
  trimmedName,
  ignored,
  instructions,
  busy,
  onChange,
  onOpenBrief,
}: {
  show: boolean;
  hasDraft: boolean;
  trimmedName: string;
  ignored: boolean;
  instructions: string;
  busy: boolean;
  onChange: (value: string) => void;
  onOpenBrief: () => void;
}) {
  if (show || hasDraft) {
    return (
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">
          What’s it for? <span className="font-normal text-muted-foreground">Optional</span>
        </span>
        <textarea
          value={instructions}
          onChange={(e) => onChange(e.target.value)}
          maxLength={16000}
          rows={4}
          placeholder="Describe its remit, preferences, or boundaries…"
          className="min-h-20 resize-y rounded-[10px] border border-input bg-transparent px-3 py-2 text-sm leading-relaxed outline-none transition-colors placeholder:text-muted-foreground focus:border-ring"
        />
      </label>
    );
  }
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <button
        type="button"
        disabled={busy}
        onClick={onOpenBrief}
        className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      >
        {trimmedName && !ignored ? 'Inspect or edit starting brief' : 'Add what it’s for'}
      </button>
    </div>
  );
}

function DialogFaceEditor({
  canFace,
  editing,
  face,
  defaultFace,
  onChange,
  onDone,
}: {
  canFace: boolean;
  editing: boolean;
  face: FaceSpec;
  defaultFace: FaceSpec;
  onChange: (next: FaceSpec | null) => void;
  onDone: () => void;
}) {
  if (!canFace || !editing) return null;
  return (
    <div className="rounded-[14px] border border-border p-3.5">
      <FaceEditor
        value={face}
        onChange={onChange}
        defaultFace={defaultFace}
        footer={
          <button
            type="button"
            onClick={onDone}
            className="h-8 rounded-[8px] px-2.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            Done
          </button>
        }
      />
    </div>
  );
}

export function NewBotDialog({
  open,
  initialName,
  onOpenChange,
}: {
  open: boolean;
  initialName: string;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, openChat, openBot, refresh } = useWorkspace();
  const existingNames = useMemo(() => state.bots.map((bot) => bot.name), [state.bots]);
  const draft = useBotDraft(existingNames, initialName);
  const [showInstructions, setShowInstructions] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const creating = useRef(false);
  const nameField = useRef<HTMLInputElement>(null);

  useOnChange(open ? initialName : null, () => {
    if (!open) return;
    draft.reset(initialName);
    setShowInstructions(false);
    setProblem('');
    setEditing(false);
  });

  const canFace = faceApiSupported(state);
  const { noModels } = newBotModel(state);

  function handleSelectTemplate(template: BotTemplate) {
    const existing = state.bots.find(
      (bot) => bot.name.toLowerCase() === template.name.toLowerCase(),
    );
    if (existing && !draft.trimmedName) {
      onOpenChange(false);
      openBot(existing.id);
      return;
    }
    draft.pickTemplate(template);
    setProblem('');
  }

  function handleOpenBrief() {
    if (!draft.instructions.trim()) draft.setInstructions(draft.generatedBrief());
    setShowInstructions(true);
  }

  async function create(event?: FormEvent) {
    event?.preventDefault();
    if (!draft.trimmedName || creating.current || noModels) return;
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
      });
      onOpenChange(false);
      if (chat) openChat(bot.id, chat.id);
      else openBot(bot.id);
      void refresh();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      creating.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !creating.current && onOpenChange(next)}>
      <DialogContent
        initialFocus={nameField}
        className="max-h-[calc(100dvh-2rem)] gap-0 overflow-hidden p-0 sm:max-w-[560px]"
      >
        <form
          onSubmit={(event) => void create(event)}
          className="flex max-h-[calc(100dvh-2rem)] min-w-0 flex-col"
        >
          <div className="scroll-quiet min-h-0 min-w-0 flex-1 overflow-y-auto">
            <NewBotHeader
              face={draft.face}
              trimmedName={draft.trimmedName}
              busy={busy}
              editing={editing}
              canFace={canFace}
              onToggleEdit={() => setEditing((prev) => !prev)}
            />
            <div className="flex flex-col gap-3.5 px-5 pb-5 sm:px-6">
              <DialogFaceEditor
                canFace={canFace}
                editing={editing}
                face={draft.face}
                defaultFace={draft.defaultFace}
                onChange={draft.setCustomFace}
                onDone={() => setEditing(false)}
              />
              <label className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">Name</span>
                <input
                  ref={nameField}
                  value={draft.name}
                  onChange={(e) => draft.changeName(e.target.value)}
                  maxLength={80}
                  required
                  autoComplete="off"
                  placeholder="Travel Planner, FinanceBot, or any name…"
                  className="h-10 rounded-[10px] border border-input bg-transparent px-3 text-base outline-none transition-colors placeholder:text-muted-foreground focus:border-ring"
                />
              </label>
              {draft.trimmedName ? (
                <InferredRolePanel
                  name={draft.trimmedName}
                  inferred={draft.effectiveInferred}
                  matchingTemplates={draft.matchingTemplates}
                  selectedFocuses={draft.selectedFocuses}
                  ignored={draft.ignoredInference}
                  refining={draft.refining}
                  disabled={busy || noModels}
                  onToggleFocus={draft.toggleFocus}
                  onIgnore={draft.ignoreSuggestions}
                  onRestore={() => draft.setIgnoredInference(false)}
                  onPickTemplate={(template) => draft.pickTemplate(template, true)}
                />
              ) : (
                <BotLibraryPicker
                  existingNames={existingNames}
                  selectedId={draft.selectedTemplateId}
                  disabled={busy || noModels}
                  onSelect={handleSelectTemplate}
                />
              )}
              <DialogInstructionsArea
                show={showInstructions}
                hasDraft={Boolean(draft.instructions.trim())}
                trimmedName={draft.trimmedName}
                ignored={draft.ignoredInference}
                instructions={draft.instructions}
                busy={busy}
                onChange={draft.setInstructions}
                onOpenBrief={handleOpenBrief}
              />
              <NewBotModelNotice state={state} beforeOpen={() => onOpenChange(false)} />
              {problem && (
                <p role="alert" className="text-sm text-destructive">
                  {problem}
                </p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 justify-end gap-2 border-t border-border px-5 py-3.5 sm:px-6">
            <Button
              type="button"
              variant="ghost"
              className="h-9 px-3.5"
              onClick={() => onOpenChange(false)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="h-9 px-4"
              disabled={busy || noModels || !draft.trimmedName}
            >
              {busy ? 'Creating…' : 'Create'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
