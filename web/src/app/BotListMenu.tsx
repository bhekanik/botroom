import { CheckCheck, Ellipsis } from 'lucide-react';
import { IconTip, railButton } from '@/components';
import { cn } from '@/lib';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useMarkAllRead } from '@/notifications';

export function BotListMenu({
  rail = false,
  bottom = false,
}: {
  rail?: boolean;
  bottom?: boolean;
}) {
  const side = rail ? 'right' : bottom ? 'top' : 'bottom';
  const markAll = useMarkAllRead();
  const trigger = (
    <button
      type="button"
      aria-label="Bot list menu"
      className={cn(
        rail
          ? railButton
          : 'flex size-9 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground transition-colors duration-[120ms] hover:bg-sidebar-accent hover:text-foreground',
        bottom && 'size-11',
        'aria-expanded:bg-sidebar-accent aria-expanded:text-foreground',
      )}
    >
      <Ellipsis className="size-4" strokeWidth={1.75} />
    </button>
  );
  return (
    <DropdownMenu>
      <IconTip label="Bot list menu" side={side} sideOffset={rail ? 8 : 4}>
        <DropdownMenuTrigger render={trigger} />
      </IconTip>
      <DropdownMenuContent
        side={side}
        align={rail ? 'start' : 'end'}
        sideOffset={6}
        className="home-menu w-48 p-1.5"
      >
        <DropdownMenuItem disabled={!markAll.available} onClick={() => void markAll.run()}>
          <CheckCheck strokeWidth={1.75} />
          Mark all as read
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
