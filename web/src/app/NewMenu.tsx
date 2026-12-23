import { SquarePen, Plus, Users } from 'lucide-react';
import { cn } from '@/lib';
import { IconTip } from '@/components';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useWorkspace } from '@/workspace-context';
import { Button } from '@/components/ui/button';

export function NewMenu({ rail = false, bottom = false }: { rail?: boolean; bottom?: boolean }) {
  const side = rail ? 'right' : bottom ? 'top' : 'bottom';
  const { openNewBot, openNewGroup } = useWorkspace();
  const trigger = (
    <Button
      aria-label="New bot or group"
      variant="sidebar"
      size={rail ? 'icon-xl' : 'icon-lg'}
      className={cn('rounded-lg', bottom && 'size-11')}
    >
      <Plus className="size-4" strokeWidth={1.75} />
    </Button>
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
