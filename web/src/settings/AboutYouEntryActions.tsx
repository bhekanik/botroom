import type { Ref } from 'react';
import { CircleHelp, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AboutYouRowMenu } from './AboutYouRowMenu';
import { Button } from '@/components/ui/button';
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
      <Button
        aria-label="Why does it think that?"
        aria-expanded={why}
        aria-controls={whyId}
        variant="ghost"
        size="icon"
        onClick={onWhy}
      >
        <CircleHelp className="size-4" strokeWidth={1.75} />
      </Button>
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
            <Button
              aria-label={pinned ? 'Unpin' : 'Pin'}
              aria-pressed={pinned}
              variant="ghost"
              size="icon"
              disabled={busy}
              onClick={onPin}
            />
          }
        >
          <PinIcon className="size-4" strokeWidth={1.75} />
        </TooltipTrigger>
        <TooltipContent>{pinned ? 'Unpin' : 'Pin: always first in what bots read'}</TooltipContent>
      </Tooltip>
      <Button aria-label="Edit" variant="ghost" size="icon" disabled={busy} onClick={onEdit}>
        <Pencil className="size-4" strokeWidth={1.75} />
      </Button>
      <Button
        ref={forgetTrigger}
        aria-label="Forget"
        aria-expanded={forgetting}
        variant="ghost"
        size="icon"
        disabled={busy}
        onClick={onForget}
      >
        <Trash2 className="size-4" strokeWidth={1.75} />
      </Button>
    </>
  );
}
