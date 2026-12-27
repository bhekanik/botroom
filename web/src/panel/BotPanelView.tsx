import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { FaceSpec } from '@/faces';
import { panelSnapshot, type Bot } from '@/data';
import { KeepPdfLayout, ModalToastViewport } from '@/components';
import { useWorkspace, useWorkspaceLayout } from '@/workspace-context';
import { lastInputWasKeyboard } from '@/shortcuts';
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
import { PanelHeaderBar } from './PanelHeaderBar';
import { DetailsTab } from './details/DetailsTab';
import { MemoryTab } from './memory/MemoryTab';
import { WorkTab } from './work/WorkTab';
import { LibraryTab } from './library/LibraryTab';
import { useLibraryPrefetch } from './library/library-query';
import { ComputerTab } from './computer/ComputerTab';
import { TrustTab } from './trust/TrustTab';
import { botWaitingSections, sectionCount } from './requests/waiting-rows';

export function BotPanelView() {
  const { narrow } = useWorkspace();
  const [readingInSheet, setReadingInSheet] = useState<boolean | null>(null);
  const sheet = readingInSheet ?? narrow;
  const keepLayout = useCallback(() => {
    setReadingInSheet(sheet);
    return () => setReadingInSheet(null);
  }, [sheet]);
  return (
    <KeepPdfLayout value={keepLayout}>
      <PanelLayout narrow={sheet} />
    </KeepPdfLayout>
  );
}

function PanelLayout({ narrow }: { narrow: boolean }) {
  const { bot } = useWorkspace();
  const route = usePanelRoute();

  if (!bot) return null;
  const tab = route.tab;
  if (narrow) {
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
          initialFocus={false}
          data-bot-panel={bot.id}
          className="gap-0 rounded-t-[18px] bg-background p-0 outline-none data-[side=bottom]:h-[90dvh]"
        >
          <ModalToastViewport />
          {tab && (
            <PanelBody
              key={bot.id}
              bot={bot}
              tab={tab}
              onTab={route.open}
              onClose={route.close}
              sheet
            />
          )}
        </SheetContent>
      </Sheet>
    );
  }
  if (!tab) return null;
  return <DesktopPanel bot={bot} tab={tab} onTab={route.open} onClose={route.close} />;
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
  const aside = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!lastInputWasKeyboard()) return;
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    aside.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    return () => {
      if (
        from?.isConnected &&
        (!document.activeElement || document.activeElement === document.body)
      )
        from.focus();
    };
  }, []);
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
      className="animate-panel-in relative flex h-full shrink-0 flex-col border-l border-border bg-background"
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

type ComputerBadge = 'needs-you' | 'held' | 'live' | null;

function PanelTabBadge({
  value,
  waitingCount,
  computerBadge,
}: {
  value: PanelTab;
  waitingCount: number;
  computerBadge: ComputerBadge;
}) {
  if (value === 'work' && waitingCount > 0) {
    return (
      <span
        aria-label={`${waitingCount} waiting`}
        className="ml-0.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-amber-500/20 px-1 text-[10px] font-semibold tabular text-amber-800 dark:text-amber-300"
      >
        {waitingCount}
      </span>
    );
  }
  if (value === 'computer' && computerBadge) {
    const label =
      computerBadge === 'needs-you'
        ? 'Needs you in browser'
        : computerBadge === 'held'
          ? 'You have control'
          : 'Computer live';
    const dot =
      computerBadge === 'needs-you'
        ? 'bg-amber-500'
        : computerBadge === 'held'
          ? 'bg-info'
          : 'bg-emerald-500';
    return (
      <span aria-label={label} className={`ml-0.5 inline-block size-1.5 rounded-full ${dot}`} />
    );
  }
  return null;
}

function PanelBody({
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
  const { note: linkedNote } = usePanelRoute();
  const { state } = useWorkspace();
  const prefetchLibrary = useLibraryPrefetch(bot);
  const [draft, setDraft] = useState<FaceSpec | null>(null);
  const overlayAtKey = useRef(false);
  useEffect(() => {
    const read = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape')
        overlayAtKey.current = !!document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
        );
    };
    window.addEventListener('keydown', read, true);
    return () => window.removeEventListener('keydown', read, true);
  }, []);
  const snapshot = panelSnapshot(state);
  const waitingCount = botWaitingSections(state, bot.id).reduce(
    (sum, section) => sum + sectionCount(section),
    0,
  );
  const computer = snapshot.botComputers.get(bot.id);
  const computerBadge: ComputerBadge =
    computer?.controlledBy === 'you'
      ? 'held'
      : computer?.needsYou
        ? 'needs-you'
        : computer?.state === 'running' ||
            computer?.state === 'starting' ||
            computer?.controlledBy === 'bot'
          ? 'live'
          : null;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (
          event.key !== 'Escape' ||
          sheet ||
          event.defaultPrevented ||
          !event.currentTarget.contains(event.target as Node)
        )
          return;
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
          return;
        if (overlayAtKey.current) return;
        if (tab === 'computer' && computer?.controlledBy === 'you') return;
        onClose();
      }}
    >
      <PanelHeaderBar
        bot={bot}
        sheet={sheet}
        draft={draft}
        setDraft={setDraft}
        waitingCount={waitingCount}
        onClose={onClose}
      />
      <Tabs
        value={tab}
        onValueChange={(value) => {
          if (isPanelTab(value)) onTab(value);
        }}
        className="min-h-0 flex-1 gap-0"
      >
        <TabsList
          aria-label="Bot panel"
          className="scroll-quiet w-full !h-auto flex-nowrap justify-between gap-0 overflow-x-auto rounded-none border-b border-border/60 bg-transparent px-2.5 pt-0 pb-2"
        >
          {PANEL_TABS.map((value) => (
            <TabsTrigger
              key={value}
              value={value}
              {...(value === 'library' && {
                onPointerEnter: prefetchLibrary,
                onPointerDown: prefetchLibrary,
                onFocus: prefetchLibrary,
              })}
              className="h-7 flex-none rounded-full border-0 px-[6px] text-[12px] font-medium text-muted-foreground hover:text-foreground data-active:bg-accent data-active:text-foreground data-active:shadow-none dark:data-active:border-transparent dark:data-active:bg-accent"
            >
              {TAB_LABELS[value]}
              <PanelTabBadge
                value={value}
                waitingCount={waitingCount}
                computerBadge={computerBadge}
              />
            </TabsTrigger>
          ))}
        </TabsList>
        {PANEL_TABS.map((value) => (
          <TabsContent
            key={value}
            value={value}
            className="animate-fade-in scroll-quiet min-h-0 flex-1 overflow-y-auto px-4 pt-3.5 pb-6 text-base"
          >
            {value === 'details' && <DetailsTab bot={bot} onTab={onTab} />}
            {value === 'memory' && <MemoryTab bot={bot} linked={linkedNote} />}
            {value === 'work' && <WorkTab bot={bot} />}
            {value === 'library' && <LibraryTab bot={bot} />}
            {value === 'computer' && <ComputerTab bot={bot} />}
            {value === 'trust' && <TrustTab bot={bot} />}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
