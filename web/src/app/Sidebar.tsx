import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/workspace-context';
import { cn } from '@/lib';
import { useShortcut, useRovingList } from '@/shortcuts';
import { DreamAllLine } from '@/dream';
import { AccountMenu } from './AccountMenu';
import { BotList } from './BotList';
import { RailHeader, WideHeader } from './SidebarHeader';
import { ConnectAppsEntry, DoctorEntry, HomeEntry, LogsEntry } from './SidebarPlaces';
import { Separator } from '@/components/ui/separator';

type RosterPosition = {
  context: string | null | undefined;
  top: number;
  key: string;
  offset: number;
};

const positions = new WeakMap<QueryClient, RosterPosition>();
const entries = '[data-bot-row], [data-chat-row], a[href]';

function entryKey(row: HTMLElement) {
  return row.dataset.botRow ?? row.dataset.chatRow ?? row.getAttribute('href');
}

function useRosterReturn(main: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  const context = useWorkspace().state.attention?.context;

  useLayoutEffect(() => {
    const list = ref.current;
    if (!main || !list) return;
    const saved = positions.get(client);
    positions.delete(client);
    if (!saved || saved.context !== context) return;
    const row = [...list.querySelectorAll<HTMLElement>(entries)].find(
      (entry) => entryKey(entry) === saved.key,
    );
    if (!row) {
      list.scrollTop = saved.top;
      return;
    }
    list.scrollTop +=
      row.getBoundingClientRect().top - list.getBoundingClientRect().top - saved.offset;
    row.focus({ preventScroll: true });
  }, [client, context, main]);

  function remember(event: MouseEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
      return;
    const row = event.target instanceof Element && event.target.closest<HTMLElement>(entries);
    const list = event.currentTarget;
    if (!row || !list.contains(row)) return;
    const key = entryKey(row);
    if (key === null) return;
    positions.set(client, {
      context,
      key,
      top: list.scrollTop,
      offset: row.getBoundingClientRect().top - list.getBoundingClientRect().top,
    });
  }

  return { ref, onClickCapture: main ? remember : undefined };
}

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
  const list = useRef<HTMLDivElement>(null);
  const roster = useRosterReturn(main);
  const roving = useRovingList(list, '[data-bot-row], [data-chat-row]', {
    secondary: '[data-bot-menu]',
  });
  useShortcut('botList', () => list.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus());
  const Header = rail ? RailHeader : WideHeader;

  return (
    <div
      role={main ? 'main' : 'complementary'}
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

      <div
        ref={list}
        {...roving}
        data-sidebar-list=""
        className="flex min-h-0 flex-1 flex-col bg-sidebar"
      >
        <HomeEntry rail={rail} />
        <div
          {...roster}
          className={cn(
            'scroll-quiet min-h-0 flex-1 overflow-y-auto pb-3 pt-1',
            main && 'home-roster [--spacing:4px]',
            !main && !rail && 'sidebar-roster',
          )}
        >
          <BotList rail={rail} />
          <Separator
            aria-hidden
            className={cn(
              'my-2 bg-sidebar-border',
              rail ? 'mx-auto data-horizontal:w-6' : 'mx-2 data-horizontal:w-auto',
            )}
          />
          <ConnectAppsEntry rail={rail} />
          <DoctorEntry rail={rail} />
          <LogsEntry rail={rail} />
        </div>
      </div>

      {main ? <WideHeader railHeld={railHeld} bottom /> : <AccountMenu rail={rail} />}
    </div>
  );
}
