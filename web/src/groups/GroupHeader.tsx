import { Link } from '@tanstack/react-router';
import { ChevronLeft, Info } from 'lucide-react';
import { cn } from '@/lib';
import { IconTip } from '@/components';
import { Initials } from '@/sharing';
import type { Group } from '@/data';
import { GroupFaces } from './GroupFaces';
import { buttonVariants } from '@/components/ui/button-variants';

export function GroupHeader({
  group,
  title,
  narrow,
}: {
  group: Group;
  title: string;
  narrow: boolean;
}) {
  return (
    <header
      className={cn(
        'absolute inset-x-0 top-0 z-20 flex h-16 items-center justify-center px-3 pt-[env(safe-area-inset-top)]',
        narrow ? 'relative border-b border-border bg-background' : 'pointer-events-none',
      )}
    >
      {narrow && (
        <Link
          to="/"
          aria-label="All bots and groups"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'icon-lg' }),
            'pointer-events-auto absolute left-2 rounded-full max-sm:size-11 pointer-coarse:size-11',
          )}
        >
          <ChevronLeft className="size-5" strokeWidth={1.75} />
        </Link>
      )}
      <Link
        to="/g/$groupId"
        onClick={(event) => event.currentTarget.focus({ preventScroll: true })}
        params={{ groupId: group.id }}
        search={(prev) => ({ ...prev, panel: 'group' })}
        aria-label={`${title}: people, bots and settings`}
        className="pointer-events-auto flex h-10 max-sm:min-h-11 pointer-coarse:min-h-11 max-w-[min(560px,calc(100%-112px))] items-center gap-2 rounded-full border border-input bg-card/95 pr-2 pl-1.5 shadow-float transition-colors duration-[120ms] hover:bg-accent"
      >
        <GroupFaces bots={group.bots} size={28} />
        <span className="min-w-0 truncate text-base font-medium">{title}</span>
        {!narrow && (
          <span
            className="flex items-center gap-0.5 pl-1"
            aria-label={group.people.map((p) => p.name ?? 'Someone').join(', ')}
          >
            {group.people.slice(0, 4).map((person) => (
              <Initials key={person.key} name={person.name ?? '?'} size={22} />
            ))}
          </span>
        )}
      </Link>
      <IconTip label="Group panel" side="bottom">
        <Link
          to="/g/$groupId"
          onClick={(event) => event.currentTarget.focus({ preventScroll: true })}
          params={{ groupId: group.id }}
          search={(prev) => ({ ...prev, panel: prev.panel === 'group' ? undefined : 'group' })}
          aria-label="Group panel"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'icon-lg' }),
            'pointer-events-auto absolute right-3 rounded-full max-sm:size-11 pointer-coarse:size-11',
          )}
        >
          <Info className="size-4" strokeWidth={1.75} />
        </Link>
      </IconTip>
    </header>
  );
}
