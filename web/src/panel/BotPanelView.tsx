import {
  Suspense,
  memo,
  useCallback,
  useDeferredValue,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsIndicator, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { FaceSpec } from '@/faces';
import { panelSnapshot, type Bot } from '@/data';
import { computerActive } from './computer/computer-active';
import { KeepPdfLayout } from '@/components';
import { useWorkspace, useWorkspaceLayout } from '@/workspace-context';
import { lastInputMethod, usePanelFocus } from '@/shortcuts';
import {
  isPanelTab,
  PANEL_MAX,
  PANEL_MIN,
  PANEL_TABS,
  TAB_LABELS,
  usePanelRoute,
  usePanelWidth,
  type PanelTab,
} from '@/routes';
import { PanelPages } from './load-panel';
import { PanelHeaderBar } from './PanelHeaderBar';
import { useLibraryPrefetch } from './library/library-query';
import { botWaitingSections, sectionCount } from './requests/waiting-rows';
import { Badge } from '@/components/ui/badge';

export function BotPanelView({ closing }: { closing: boolean }) {
  const { panelSheet } = useWorkspace();
  const [readingInSheet, setReadingInSheet] = useState<boolean | null>(null);
  const sheet = readingInSheet ?? panelSheet;
  const keepLayout = useCallback(() => {
    setReadingInSheet(sheet);
    return () => setReadingInSheet(null);
  }, [sheet]);
  return (
    <KeepPdfLayout value={keepLayout}>
      <PanelLayout sheet={sheet} closing={closing} />
    </KeepPdfLayout>
  );
}

function PanelLayout({ sheet, closing }: { sheet: boolean; closing: boolean }) {
  const { bot } = useWorkspace();
  const route = usePanelRoute();
  const [lastTab, setLastTab] = useState(route.tab);
  if (route.tab && lastTab !== route.tab) setLastTab(route.tab);

  if (!bot) return null;
  const tab = closing && !sheet ? lastTab : route.tab;
  if (sheet) {
    return (
      <Sheet
        open={!!tab}
        onOpenChange={(open) => {
          if (!open) route.close();
        }}
      >
        <SheetContent
          side="bottom"
          showCloseButton={false}
          initialFocus="content"
          data-bot-panel={bot.id}
          className="gap-0 rounded-t-[18px] bg-background p-0 outline-none data-[side=bottom]:h-[90dvh]"
        >
          {lastTab && (
            <PanelBody
              key={bot.id}
              bot={bot}
              tab={lastTab}
              onTab={route.changeTab}
              onClose={route.close}
              sheet
            />
          )}
        </SheetContent>
      </Sheet>
    );
  }
  if (!tab) return null;
  return <DesktopPanel bot={bot} tab={tab} onTab={route.changeTab} onClose={route.close} />;
}

function DesktopPanel({
  bot,
  tab,
  onTab,
  onClose,
}: {
  bot: Bot;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
}) {
  const [width, setWidth] = usePanelWidth();
  const shown = useWorkspaceLayout({ panelOpen: true, panelWidth: width }).panelWidth;
  const drag = useRef<{ x: number; width: number } | null>(null);
  const aside = usePanelFocus(onClose, '[role="tab"][aria-selected="true"]');
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    drag.current = { x: event.clientX, width: shown };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current) setWidth(drag.current.width + (drag.current.x - event.clientX), false);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    setWidth(drag.current.width + (drag.current.x - event.clientX), true);
    drag.current = null;
  };
  const onResizeKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 40 : 16;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setWidth(shown + step, true);
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      setWidth(shown - step, true);
    }
  };
  return (
    <aside
      ref={aside}
      aria-label={`${bot.name} details`}
      data-bot-panel={bot.id}
      style={{ width: shown }}
      className="relative flex h-full shrink-0 flex-col border-l border-border bg-background"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        aria-valuemin={PANEL_MIN}
        aria-valuemax={PANEL_MAX}
        aria-valuenow={shown}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onResizeKey}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize outline-none after:absolute after:inset-y-0 after:left-[3px] after:w-px after:bg-transparent after:transition-colors hover:after:bg-foreground/20 focus-visible:after:bg-foreground/40"
      />
      <PanelBody key={bot.id} bot={bot} tab={tab} onTab={onTab} onClose={onClose} />
    </aside>
  );
}

function PanelTabBadge({
  value,
  waitingCount,
  computerLive,
}: {
  value: PanelTab;
  waitingCount: number;
  computerLive: boolean;
}) {
  if (value === 'work' && waitingCount > 0) {
    return (
      <Badge
        variant="secondary"
        aria-label={`${waitingCount} waiting`}
        className="ml-0.5 h-3.5 min-w-3.5 bg-amber-500/20 text-[10px] font-semibold tabular text-amber-800 dark:text-amber-300"
      >
        {waitingCount}
      </Badge>
    );
  }
  if (value === 'computer' && computerLive) {
    return (
      <span
        aria-label="Computer live"
        className="ml-0.5 inline-block size-1.5 rounded-full bg-emerald-500"
      />
    );
  }
  return null;
}

function PanelTabs({ sheet, ...props }: ComponentProps<typeof Tabs> & { sheet: boolean }) {
  const ready = useDeferredValue(true, sheet || lastInputMethod() !== 'pointer');
  return ready ? <Tabs {...props} /> : null;
}

const PanelBody = memo(function PanelBody({
  bot,
  tab,
  onTab,
  onClose,
  sheet,
}: {
  bot: Bot;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
  sheet?: boolean;
}) {
  const { state } = useWorkspace();
  const prefetchLibrary = useLibraryPrefetch(bot);
  const [draft, setDraft] = useState<FaceSpec | null>(null);
  const snapshot = panelSnapshot(state);
  const waitingCount = botWaitingSections(state, bot.id).reduce(
    (sum, section) => sum + sectionCount(section),
    0,
  );
  const computer = snapshot.botComputers.get(bot.id);
  const computerLive = computerActive(computer);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeaderBar
        bot={bot}
        sheet={sheet}
        draft={draft}
        setDraft={setDraft}
        waitingCount={waitingCount}
        onClose={onClose}
      />
      <PanelTabs
        sheet={!!sheet}
        value={tab}
        onValueChange={(value) => {
          if (isPanelTab(value)) onTab(value);
        }}
        className="min-h-0 flex-1 gap-0"
      >
        <TabsList
          aria-label="Bot panel"
          className="animate-fade-in scroll-quiet relative isolate w-full !h-auto flex-nowrap justify-between gap-0 overflow-x-auto rounded-none border-b border-border/60 bg-transparent px-2.5 pt-0 pb-2 max-sm:-mt-2 max-sm:pb-0 pointer-coarse:-mt-2 pointer-coarse:pb-0"
        >
          <TabsIndicator className="pointer-events-none absolute top-[calc(var(--active-tab-top)+var(--active-tab-height)/2-14px)] left-0 -z-10 h-7 w-[var(--active-tab-width)] translate-x-[var(--active-tab-left)] rounded-full bg-accent transition-[translate,width] duration-[160ms] ease-[var(--ease-quiet)] not-data-visible:invisible data-[activation-direction=none]:transition-none motion-reduce:transition-none" />
          {PANEL_TABS.map((value) => (
            <TabsTrigger
              key={value}
              value={value}
              {...(value === 'library' && {
                onPointerEnter: prefetchLibrary,
                onPointerDown: prefetchLibrary,
                onFocus: prefetchLibrary,
              })}
              className="h-7 flex-none rounded-full border-0 px-[6px] text-[12px] font-medium text-muted-foreground transition-colors duration-[120ms] hover:text-foreground data-selected:bg-transparent! data-selected:text-foreground data-selected:shadow-none! max-sm:h-11 max-sm:min-w-11 max-sm:px-1 pointer-coarse:h-11 pointer-coarse:min-w-11 pointer-coarse:px-1"
            >
              {TAB_LABELS[value]}
              <PanelTabBadge
                value={value}
                waitingCount={waitingCount}
                computerLive={computerLive}
              />
            </TabsTrigger>
          ))}
        </TabsList>
        <Suspense
          fallback={
            <TabsContent
              value={tab}
              className="animate-fade-in px-5 pt-4 text-sm text-muted-foreground"
            >
              <p role="status">Loading {TAB_LABELS[tab]}…</p>
            </TabsContent>
          }
        >
          <PanelPages bot={bot} onTab={onTab} />
        </Suspense>
      </PanelTabs>
    </div>
  );
});
