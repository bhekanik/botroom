import { useEffect, useState } from 'react';
import { Pencil, Share2, X } from 'lucide-react';
import { cn } from '@/lib';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { BotFace, FaceSchema, seededFace, type FaceSpec } from '@/faces';
import { undoFailure, type Bot } from '@/data';
import { IconTip, useToast } from '@/components';
import { useLive } from '@/live';
import { useWorkspace } from '@/workspace-context';
import { SHORTCUTS, keyText } from '@/shortcuts';
import { Problem, useBusyAction as useAction } from '@/forms';
import { ShareBotDialog, ownsBot } from '@/sharing';
import { faceApiSupported, isCustomFace, saveFace, undoFace } from './face-api';
import { FaceEditor, usePreviewCycle } from './FaceEditor';
import { BotName, type RenamedMentions } from './BotName';
import { MentionsSheet } from './MentionsSheet';

function statusDotTone(state: string, waitingCount: number): string {
  if (state === 'failed') return 'bg-destructive';
  if (waitingCount > 0 || state === 'waiting') return 'bg-amber-500';
  if (state === 'working' || state === 'thinking' || state === 'running') return 'bg-emerald-500';
  return 'bg-muted-foreground/45';
}

function PanelStatusLine({
  activityState,
  label,
  waitingCount,
}: {
  activityState: string;
  label: string;
  waitingCount: number;
}) {
  const status =
    label || (activityState === 'idle' || activityState === 'done' ? 'Idle' : activityState);
  const dotTone = statusDotTone(activityState, waitingCount);
  const textTone =
    activityState === 'failed'
      ? 'text-destructive'
      : waitingCount > 0
        ? 'text-amber-800 dark:text-amber-400'
        : 'text-muted-foreground';
  return (
    <p className={cn('flex items-center gap-1.5 truncate text-xs', textTone)}>
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', dotTone)} />
      <span className="truncate">{status}</span>
    </p>
  );
}

function PanelQuickActions({
  bot,
  canShare,
  sheet,
  onShare,
  onClose,
}: {
  bot: Bot;
  canShare: boolean;
  sheet?: boolean;
  onShare: () => void;
  onClose: () => void;
}) {
  const buttonClass =
    'flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground';
  return (
    <div data-panel-quick-actions className="flex shrink-0 items-center gap-0.5 self-start">
      {canShare && (
        <IconTip label={`Share ${bot.name}`} side="bottom">
          <button type="button" onClick={onShare} aria-label="Share" className={buttonClass}>
            <Share2 className="size-4" strokeWidth={1.75} />
          </button>
        </IconTip>
      )}
      <IconTip
        label="Close panel"
        keys={sheet ? undefined : keyText(SHORTCUTS.panel.keys[0])}
        side="bottom"
      >
        <button type="button" onClick={onClose} aria-label="Close panel" className={buttonClass}>
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </IconTip>
    </div>
  );
}

function RenamedMentionsBanner({
  formerName,
  editable,
  onUpdate,
  onDismiss,
}: {
  formerName: string;
  editable: number;
  onUpdate: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      className="flex max-w-full items-center gap-1 rounded-full bg-muted/55 py-1 pr-1 pl-3 text-xs dark:bg-muted/60"
    >
      <span className="min-w-0 truncate text-muted-foreground">
        {editable === 1 ? '1 place still says' : `${editable} places still say`} {formerName}
      </span>
      <button
        type="button"
        onClick={onUpdate}
        className="h-6 shrink-0 rounded-full px-2 text-foreground transition-colors duration-[120ms] hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
      >
        Update mentions…
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground"
      >
        <X className="size-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
}

export function PanelHeaderBar({
  bot,
  sheet,
  draft,
  setDraft,
  waitingCount,
  onClose,
}: {
  bot: Bot;
  sheet?: boolean;
  draft: FaceSpec | null;
  setDraft: (face: FaceSpec | null) => void;
  waitingCount: number;
  onClose: () => void;
}) {
  const { state, activity } = useWorkspace();
  const mine = ownsBot(state, bot);
  const [sharing, setSharing] = useState(false);
  const [renamed, setRenamed] = useState<RenamedMentions | null>(null);
  const [mentionsOpen, setMentionsOpen] = useState(false);
  const current = activity(bot.id);
  const editable = renamed?.mentions.filter((m) => m.editable).length ?? 0;

  return (
    <div className="relative flex shrink-0 flex-col gap-2 px-4 pt-3 pb-2">
      {sheet && (
        <span aria-hidden className="mx-auto mb-0.5 h-1 w-9 rounded-full bg-foreground/15" />
      )}
      <div className="flex items-center gap-3">
        <HeaderFace bot={bot} draft={draft} setDraft={setDraft} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <BotName bot={bot} sheet={sheet} onRenamed={setRenamed} />
          <PanelStatusLine
            activityState={current.state}
            label={current.label}
            waitingCount={waitingCount}
          />
        </div>
        <PanelQuickActions
          bot={bot}
          canShare={mine && Boolean(bot.access)}
          sheet={sheet}
          onShare={() => setSharing(true)}
          onClose={onClose}
        />
      </div>
      {mine && <ShareBotDialog bot={bot} open={sharing} onOpenChange={setSharing} />}
      {renamed && editable > 0 && (
        <RenamedMentionsBanner
          formerName={renamed.formerName}
          editable={editable}
          onUpdate={() => setMentionsOpen(true)}
          onDismiss={() => setRenamed(null)}
        />
      )}
      {renamed && (
        <MentionsSheet
          bot={bot}
          formerName={renamed.formerName}
          initial={renamed.mentions}
          open={mentionsOpen}
          onOpenChange={setMentionsOpen}
          onApplied={(remaining) =>
            setRenamed(
              remaining.some((m) => m.editable)
                ? { formerName: renamed.formerName, mentions: remaining }
                : null,
            )
          }
        />
      )}
    </div>
  );
}

function HeaderFace({
  bot,
  draft,
  setDraft,
}: {
  bot: Bot;
  draft: FaceSpec | null;
  setDraft: (face: FaceSpec | null) => void;
}) {
  const { state, faces, activity, refresh } = useWorkspace();
  const toast = useToast();
  const supported = faceApiSupported(state) && ownsBot(state, bot);
  const saved = faces.get(bot.id) ?? seededFace(bot.id);
  const [settled, setSettled] = useState<FaceSpec | null>(null);
  const save = useAction();
  const editing = draft !== null;
  const cycle = usePreviewCycle(editing);
  if (settled && sameFace(settled, saved)) setSettled(null);
  useEffect(() => {
    if (!settled) return;
    const timer = setTimeout(() => setSettled(null), 5000);
    return () => clearTimeout(timer);
  }, [settled]);

  const { status, offline } = useLive();
  const still = status === 'down' || offline;
  const shown = draft ?? settled ?? saved;
  const face = FaceSchema.safeParse(shown).success ? shown : seededFace(bot.id);
  const current = activity(bot.id);
  const label = `${bot.name}, ${current.label || 'idle'}`;
  if (!supported)
    return (
      <BotFace
        face={face}
        state={current.state}
        size={52}
        paused={still}
        label={label}
        className="shrink-0"
      />
    );

  const wasCustom = isCustomFace(bot);
  const before = saved;
  const done = async () => {
    if (!draft) return;
    if (sameFace(draft, before)) {
      setDraft(null);
      return;
    }
    const result = await save.run(() =>
      saveFace(bot.id, sameFace(draft, seededFace(bot.id)) ? null : draft),
    );
    if (!result) return;
    setSettled(result.face ?? draft);
    setDraft(null);
    await refresh();
    toast.show('Face updated', {
      label: 'Undo',
      run: () => {
        void undoFace(bot.id, result, wasCustom ? before : null).then(
          () => refresh(),
          (error) => {
            toast.show(undoFailure(error));
            void refresh();
          },
        );
      },
    });
  };
  return (
    <Popover
      open={editing}
      onOpenChange={(open) => {
        if (!open && !save.busy) {
          setDraft(null);
          save.setProblem('');
        }
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={`Edit ${bot.name}’s face`}
            onClick={() => setDraft(saved)}
            className="group relative shrink-0 rounded-[18px] outline-none transition-transform duration-[120ms] focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[.97]"
          >
            <BotFace
              face={face}
              state={editing ? cycle : current.state}
              size={52}
              paused={!editing && still}
              label={label}
            />
            <span
              aria-hidden
              className="absolute -right-0.5 -bottom-0.5 flex size-5 items-center justify-center rounded-full border border-border bg-background/95 text-muted-foreground shadow-sm transition-colors group-hover:text-foreground"
            >
              <Pencil className="size-2.5" strokeWidth={2} />
            </span>
          </button>
        }
      />
      <PopoverContent side="bottom" align="center" sideOffset={8} className="w-[300px] p-3.5">
        {draft && (
          <FaceEditor
            value={draft}
            onChange={setDraft}
            defaultFace={seededFace(bot.id)}
            footer={
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDraft(null);
                    save.setProblem('');
                  }}
                  disabled={save.busy}
                >
                  Cancel
                </Button>
                <Button size="sm" onClick={() => void done()} disabled={save.busy}>
                  {save.busy ? 'Saving…' : 'Done'}
                </Button>
              </>
            }
          />
        )}
        <Problem>{save.problem}</Problem>
      </PopoverContent>
    </Popover>
  );
}

function sameFace(a: FaceSpec, b: FaceSpec): boolean {
  return a.body === b.body && a.color === b.color && a.eyes === b.eyes && a.eyeScale === b.eyeScale;
}
