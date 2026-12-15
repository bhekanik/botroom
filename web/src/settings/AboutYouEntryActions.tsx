import type { Ref } from 'react';
import { CircleHelp, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AboutYouRowMenu } from './AboutYouRowMenu';

const iconButton =
  'flex size-8 shrink-0 items-center justify-center rounded-[8px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground disabled:opacity-50 disabled:pointer-events-none';

type ChangeActions = {
  pinned: boolean;
  busy: boolean;
  forgetting: boolean;
  forgetTrigger: Ref<HTMLButtonElement>;
  onPin: () => void;
  onEdit: () => void;
  onForget: () => void;
};

export function EntryActions({
  narrow,
  why,
  whyId,
  moreTrigger,
  onWhy,
  ...change
}: ChangeActions & {
  narrow: boolean;
  why: boolean;
  whyId: string;
  moreTrigger: Ref<HTMLButtonElement>;
  onWhy: () => void;
}) {
  return (
    <>
      <button
        type="button"
        aria-label="Why does it think that?"
        aria-expanded={why}
        aria-controls={whyId}
        className={iconButton}
        onClick={onWhy}
      >
        <CircleHelp className="size-4" strokeWidth={1.75} />
      </button>
      {narrow ? (
        <AboutYouRowMenu
          pinned={change.pinned}
          busy={change.busy}
          triggerRef={moreTrigger}
          onPin={change.onPin}
          onEdit={change.onEdit}
          onForget={change.onForget}
        />
      ) : (
        <WideActions {...change} />
      )}
    </>
  );
}

function WideActions({
  pinned,
  busy,
  forgetting,
  forgetTrigger,
  onPin,
  onEdit,
  onForget,
}: ChangeActions) {
  const PinIcon = pinned ? PinOff : Pin;
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={pinned ? 'Unpin' : 'Pin'}
              aria-pressed={pinned}
              className={iconButton}
              disabled={busy}
              onClick={onPin}
            />
          }
        >
          <PinIcon className="size-4" strokeWidth={1.75} />
        </TooltipTrigger>
        <TooltipContent>{pinned ? 'Unpin' : 'Pin: always first in what bots read'}</TooltipContent>
      </Tooltip>
      <button
        type="button"
        aria-label="Edit"
        className={iconButton}
        disabled={busy}
        onClick={onEdit}
      >
        <Pencil className="size-4" strokeWidth={1.75} />
      </button>
      <button
        ref={forgetTrigger}
        type="button"
        aria-label="Forget"
        aria-expanded={forgetting}
        className={iconButton}
        disabled={busy}
        onClick={onForget}
      >
        <Trash2 className="size-4" strokeWidth={1.75} />
      </button>
    </>
  );
}
