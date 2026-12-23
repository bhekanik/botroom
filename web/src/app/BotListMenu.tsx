import { CheckCheck, Ellipsis } from 'lucide-react';
import { IconTip } from '@/components';
import { cn } from '@/lib';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useMarkAllRead } from '@/notifications';
import { Button } from '@/components/ui/button';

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
    <Button
      aria-label="Bot list menu"
      variant="sidebar"
      size={rail ? 'icon-xl' : 'icon-lg'}
      className={cn('rounded-lg', bottom && 'size-11')}
    >
      <Ellipsis className="size-4" strokeWidth={1.75} />
    </Button>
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
