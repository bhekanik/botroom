import { useRef, type Ref } from 'react';
import { Ellipsis, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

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
  const handedOn = useRef(false);
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) handedOn.current = false;
      }}
    >
      <DropdownMenuTrigger
        ref={triggerRef}
        aria-label="More"
        disabled={busy}
        className="flex size-8 shrink-0 items-center justify-center rounded-[8px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-accent"
      >
        <Ellipsis aria-hidden className="size-4" strokeWidth={1.75} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44" finalFocus={() => !handedOn.current}>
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
            handedOn.current = true;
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
