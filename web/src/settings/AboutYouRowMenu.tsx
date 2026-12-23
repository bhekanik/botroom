import { useState, type Ref } from 'react';
import { Ellipsis, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { buttonVariants } from '@/components/ui/button-variants';

export function AboutYouRowMenu({
  pinned,
  busy,
  triggerRef,
  onPin,
  onEdit,
  onForget,
}: {
  pinned: boolean;
  busy: boolean;
  triggerRef: Ref<HTMLButtonElement>;
  onPin: () => void;
  onEdit: () => void;
  onForget: () => void;
}) {
  const [handedOn, setHandedOn] = useState(false);
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) setHandedOn(false);
      }}
    >
      <DropdownMenuTrigger
        ref={triggerRef}
        aria-label="More"
        disabled={busy}
        className={buttonVariants({ variant: 'ghost', size: 'icon' })}
      >
        <Ellipsis aria-hidden className="size-4" strokeWidth={1.75} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-44"
        finalFocus={handedOn ? 'none' : 'trigger'}
      >
        <DropdownMenuItem onClick={onPin}>
          {pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
          {pinned ? 'Unpin' : 'Pin'}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onEdit}>
          <Pencil aria-hidden />
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="destructive"
          onClick={() => {
            setHandedOn(true);
            onForget();
          }}
        >
          <Trash2 aria-hidden />
          Forget…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
