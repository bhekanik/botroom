import { Search } from 'lucide-react';
import { cn } from '@/lib';
import { openPalette } from '@/palette';
import { SHORTCUTS, ariaKeys, keyText } from '@/shortcuts';
import { RailTip, railButton } from '@/components';
import { useWorkspace } from '@/workspace-context';
import { AccountMenu } from './AccountMenu';
import { BotListMenu } from './BotListMenu';
import { NewMenu } from './NewMenu';
import { SidebarToggle } from './SidebarRail';
import './home-menus.css';

export function RailHeader({ railHeld }: { railHeld: boolean }) {
  return (
    <div className="home-toolbar flex shrink-0 flex-col items-center gap-1 pt-2.5 pb-1">
      {!railHeld && <SidebarToggle rail />}
      <RailTip label="Search" keys={keyText(SHORTCUTS.search.keys[0])}>
        <button
          type="button"
          onClick={openPalette}
          aria-label="Search bots and actions"
          aria-keyshortcuts={ariaKeys(SHORTCUTS.search.keys[0])}
          className={railButton}
        >
          <Search aria-hidden className="size-4" strokeWidth={1.75} />
        </button>
      </RailTip>
      <NewMenu rail />
      <BotListMenu rail />
    </div>
  );
}

export function WideHeader({ railHeld, bottom = false }: { railHeld: boolean; bottom?: boolean }) {
  const { narrow } = useWorkspace();
  const menus = (
    <>
      <NewMenu bottom={bottom} />
      <BotListMenu bottom={bottom} />
    </>
  );
  return (
    <div
      className={cn(
        'flex shrink-0 items-center gap-1 px-3',
        bottom
          ? 'flex-wrap border-t border-sidebar-border pt-1.5 pb-[calc(6px+env(safe-area-inset-bottom))] [--spacing:4px]'
          : 'home-toolbar h-14 pt-[env(safe-area-inset-top)]',
      )}
    >
      {bottom && <AccountMenu bottom />}
      {bottom && menus}
      <button
        type="button"
        onClick={openPalette}
        aria-keyshortcuts={ariaKeys(SHORTCUTS.search.keys[0])}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 rounded-[10px] text-base text-muted-foreground transition-colors duration-[120ms] hover:text-foreground',
          bottom
            ? 'min-h-11 justify-center bg-sidebar-accent/80 px-2 hover:bg-sidebar-accent active:bg-sidebar-foreground/15 active:text-sidebar-foreground'
            : 'home-toolbar-search h-9 pl-2.5 pr-2 hover:bg-sidebar-accent/60',
        )}
      >
        <Search aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
        <span className={bottom ? undefined : 'flex-1 text-left'}>
          Search <span className="sr-only">bots and actions</span>
        </span>
        {!narrow && (
          <kbd aria-hidden className="font-sans text-xs text-muted-foreground">
            {keyText(SHORTCUTS.search.keys[0])}
          </kbd>
        )}
      </button>
      {!bottom && menus}
      {!narrow && !railHeld && <SidebarToggle rail={false} />}
    </div>
  );
}
