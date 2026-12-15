import { SquarePen, Plus, Users } from 'lucide-react';
import { cn } from '@/lib';
import { IconTip, railButton } from '@/components';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useWorkspace } from '@/workspace-context';

export function NewMenu({ rail = false, bottom = false }: { rail?: boolean; bottom?: boolean }) {
  const side = rail ? 'right' : bottom ? 'top' : 'bottom';
  const { openNewBot, openNewGroup } = useWorkspace();
  const trigger = (
    <button
      type="button"
      aria-label="New bot or group"
      className={cn(
        rail
          ? railButton
          : 'flex size-9 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground transition-colors duration-[120ms] hover:bg-sidebar-accent hover:text-foreground',
        bottom && 'size-11',
        'aria-expanded:bg-sidebar-accent aria-expanded:text-foreground',
      )}
    >
      <Plus className="size-4" strokeWidth={1.75} />
    </button>
  );
  return (
    <DropdownMenu>
      <IconTip label="New bot or group" side={side} sideOffset={rail ? 8 : 4}>
        <DropdownMenuTrigger render={trigger} />
      </IconTip>
      <DropdownMenuContent
        side={side}
        align={rail ? 'start' : 'end'}
        sideOffset={6}
        className="home-menu w-56 p-1.5"
      >
        <DropdownMenuItem onClick={() => openNewBot()}>
          <SquarePen strokeWidth={1.75} />
          New bot
        </DropdownMenuItem>
        <DropdownMenuItem onClick={openNewGroup}>
          <Users strokeWidth={1.75} />
          New group
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
