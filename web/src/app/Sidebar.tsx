import { useRef, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@/lib';
import { DropdownMenuContainer } from '@/components/ui/dropdown-menu';
import { useShortcut, useRovingList } from '@/shortcuts';
import { DreamAllLine } from '@/dream';
import { AccountMenu } from './AccountMenu';
import { BotList } from './BotList';
import { RailHeader, WideHeader } from './SidebarHeader';
import { ConnectAppsEntry, DoctorEntry, HomeEntry, LogsEntry } from './SidebarPlaces';

export function Sidebar({
  className,
  style,
  main = false,
  top,
  rail = false,
  railHeld = false,
}: {
  className?: string;
  style?: CSSProperties;
  main?: boolean;
  top?: ReactNode;
  rail?: boolean;
  railHeld?: boolean;
}) {
  const Landmark = main ? 'main' : 'aside';
  const landmark = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const roving = useRovingList(list, '[data-bot-row], [data-chat-row]', {
    secondary: '[data-bot-menu]',
  });
  useShortcut('botList', () => list.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus());
  const Header = rail ? RailHeader : WideHeader;

  const sidebar = (
    <Landmark
      ref={landmark}
      aria-label="Bots"
      data-rail={rail || undefined}
      style={style}
      className={cn(
        'flex h-full flex-col bg-sidebar text-sidebar-foreground md:border-r md:border-sidebar-border',
        main && 'pt-[env(safe-area-inset-top)]',
        className,
      )}
    >
      {main && <h1 className="sr-only">Bots</h1>}
      {!main && <Header railHeld={railHeld} />}

      {!rail && <DreamAllLine />}

      {top}

      <div ref={list} {...roving} className="flex min-h-0 flex-1 flex-col">
        <HomeEntry rail={rail} />
        <div
          className={cn(
            'scroll-quiet min-h-0 flex-1 overflow-y-auto pb-3 pt-1',
            main && 'home-roster [--spacing:4px]',
            !main && !rail && 'sidebar-roster',
          )}
        >
          <BotList rail={rail} />
          <hr
            aria-hidden
            className={cn('my-2 border-sidebar-border', rail ? 'mx-auto w-6' : 'mx-2')}
          />
          <ConnectAppsEntry rail={rail} />
          <DoctorEntry rail={rail} />
          <LogsEntry rail={rail} />
        </div>
      </div>

      {main ? <WideHeader railHeld={railHeld} bottom /> : <AccountMenu rail={rail} />}
    </Landmark>
  );
  return <DropdownMenuContainer value={landmark}>{sidebar}</DropdownMenuContainer>;
}
