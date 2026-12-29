import { Search } from 'lucide-react';
import { cn } from '@/lib';
import { openPalette, preloadPalette } from '@/palette';
import { SHORTCUTS, ariaKeys, keyText } from '@/shortcuts';
import { RailTip } from '@/components';
import { useWorkspace } from '@/workspace-context';
import { AccountMenu } from './AccountMenu';
import { BotListMenu } from './BotListMenu';
import { NewMenu } from './NewMenu';
import { SidebarToggle } from './SidebarRail';
import './home-menus.css';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';

const warmSearch = () => void preloadPalette().catch(() => {});
const searchAction = {
  onClick: openPalette,
  onFocus: warmSearch,
  onPointerEnter: warmSearch,
  onPointerDown: warmSearch,
};

export function RailHeader({ railHeld }: { railHeld: boolean }) {
  return (
    <div className="home-toolbar flex shrink-0 flex-col items-center gap-1 pt-2.5 pb-1">
      {!railHeld && <SidebarToggle rail />}
      <RailTip label="Search" keys={keyText(SHORTCUTS.search.keys[0])}>
        <Button
          {...searchAction}
          aria-label="Search bots and actions"
          aria-keyshortcuts={ariaKeys(SHORTCUTS.search.keys[0])}
          variant="sidebar"
          size="icon-xl"
        >
          <Search aria-hidden className="size-4" strokeWidth={1.75} />
        </Button>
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
      <Button
        {...searchAction}
        aria-keyshortcuts={ariaKeys(SHORTCUTS.search.keys[0])}
        variant="quiet"
        className={cn(
          'min-w-0 flex-1 gap-2 rounded-lg text-base',
          bottom
            ? 'min-h-11 justify-center bg-sidebar-accent/80 px-2 hover:bg-sidebar-accent active:bg-sidebar-foreground/15 active:text-sidebar-foreground'
            : 'home-toolbar-search h-9 pl-2.5 pr-2 hover:bg-sidebar-accent/60',
        )}
      >
        <Search aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
        <span className={bottom ? undefined : 'flex-1 text-left'}>
          Search <span className="sr-only">bots and actions</span>
        </span>
        {!narrow && <Kbd aria-hidden>{keyText(SHORTCUTS.search.keys[0])}</Kbd>}
      </Button>
      {!bottom && menus}
      {!narrow && !railHeld && <SidebarToggle rail={false} />}
    </div>
  );
}
