import { memo, Suspense, useEffect, useMemo } from 'react';
import { ChatHeader, Conversation, TranscriptSkeleton } from '@/chat';
import { DoctorPage } from '@/doctor';
import { botAccentVars } from '@/faces';
import { GroupPanelSlot, GroupView, NewGroup } from '@/groups';
import { cn } from '@/lib';
import { LogsPage } from '@/activity';
import { BotPanelSlot } from '@/panel';
import { SearchPage } from '@/search';
import { player, PlayerBarSlot } from '@/voice';
import { RAIL_WIDTH, SIDEBAR_WIDTH, useWorkspace, type WorkspaceLayout } from '@/workspace-context';
import { Room } from '@/world';
import { FirstRun } from './FirstRun';
import { OpenInApp } from './OpenInApp';
import { Sidebar } from './Sidebar';
import type { usePanelMotion } from './use-panel-motion';
import { useSidebarMotion } from './use-sidebar-motion';
import { useDeviceTimezone } from './use-device-timezone';
import { buttonVariants } from '@/components/ui/button-variants';

function isStandalonePage(routeId: string, doctorEnabled: boolean) {
  return routeId === '/search' || routeId === '/logs' || (routeId === '/doctor' && doctorEnabled);
}

export function WorkspaceFrame({
  routeId,
  layout,
}: {
  routeId: string;
  layout: WorkspaceLayout & { motion: ReturnType<typeof usePanelMotion> };
}) {
  const { state, bot, faces, narrow, groupId } = useWorkspace();
  useDeviceTimezone();
  useEffect(() => () => player.stop(), []);
  const firstRun = state.bots.length === 0;
  const ownPage = isStandalonePage(routeId, !!state.doctorSettings);
  const home = !firstRun && !bot && !ownPage && !groupId;
  const showMain = !home || !narrow;
  const face = bot ? faces.get(bot.id) : undefined;
  return (
    <div
      className="bot-scope flex h-dvh overflow-hidden bg-background text-foreground"
      style={face ? botAccentVars(face.color) : undefined}
    >
      {showMain && <SkipLink />}
      {!firstRun && <WorkspaceSidebar home={narrow && home} layout={layout} />}
      <div className={narrow ? 'contents' : 'workspace-desk flex min-w-0 flex-1'}>
        {showMain && <MainArea routeId={routeId} home={home} />}
        {!firstRun && <SidePanels groupId={groupId} motion={layout.motion} />}
      </div>
    </div>
  );
}

function SkipLink() {
  return (
    <a
      href="#main"
      onClick={(event) => {
        event.preventDefault();
        document.getElementById('main')?.focus();
      }}
      className={cn(
        buttonVariants(),
        'sr-only text-base focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50',
      )}
    >
      Skip to content
    </a>
  );
}

function WorkspaceSidebar({ home, layout }: { home: boolean; layout: WorkspaceLayout }) {
  const { narrow } = useWorkspace();
  const { sidebar, rail, held } = useSidebarMotion(layout, narrow);
  const width = layout.rail ? RAIL_WIDTH : SIDEBAR_WIDTH;
  const roster = useMemo(
    () => (
      <Sidebar
        main={home}
        rail={!narrow && rail}
        railHeld={held}
        className={cn('shrink-0', narrow && (home ? 'w-full' : 'hidden'))}
        style={narrow ? undefined : { width: rail ? RAIL_WIDTH : SIDEBAR_WIDTH }}
        top={narrow && <Room visible={home} compact />}
      />
    ),
    [home, narrow, rail, held],
  );
  return (
    <div
      ref={sidebar}
      data-collapsed={(layout.rail && !narrow) || undefined}
      className={narrow ? 'contents' : 'workspace-sidebar h-full shrink-0'}
      style={narrow ? undefined : { width }}
    >
      {roster}
    </div>
  );
}

const MainArea = memo(function MainArea({ routeId, home }: { routeId: string; home: boolean }) {
  const { state, bot, groupId } = useWorkspace();
  const ownPage = isStandalonePage(routeId, !!state.doctorSettings);
  const hasComposer =
    state.bots.length > 0 && !ownPage && ((!!groupId && groupId !== 'new') || (!groupId && !!bot));
  return (
    <main id="main" tabIndex={-1} className="outline-none relative flex min-w-0 flex-1 flex-col">
      <OpenInApp />
      <Suspense
        fallback={
          hasComposer ? (
            <div className="relative mx-auto flex h-full w-full max-w-[720px] flex-col px-4 pt-16 pb-4 sm:px-6">
              {!groupId && <ChatHeader />}
              <TranscriptSkeleton />
              <div
                aria-hidden
                className="mt-auto h-24 rounded-[20px] border border-input bg-card"
              />
            </div>
          ) : (
            <div className="flex-1" />
          )
        }
      >
        {!home && <CurrentView routeId={routeId} />}
      </Suspense>
      <Room visible={home} />
      {!hasComposer && <PlayerBarSlot docked="bottom" />}
    </main>
  );
});

function CurrentView({ routeId }: { routeId: string }) {
  const { state, bot, groupId } = useWorkspace();
  if (!state.bots.length) return <FirstRun />;
  if (routeId === '/search') return <SearchPage />;
  if (routeId === '/logs') return <LogsPage />;
  if (routeId === '/doctor' && state.doctorSettings) return <DoctorPage />;
  if (groupId === 'new') return <NewGroup />;
  if (groupId) return <GroupView key={groupId} groupId={groupId} />;
  return bot ? <Conversation key={bot.id} /> : null;
}

function SidePanels({
  groupId,
  motion: { dock, closing },
}: {
  groupId: string | null;
  motion: ReturnType<typeof usePanelMotion>;
}) {
  return (
    <div ref={dock} inert={closing} className="flex h-full shrink-0">
      <BotPanelSlot closing={closing} />
      {groupId && groupId !== 'new' && (
        <Suspense fallback={null}>
          <GroupPanelSlot groupId={groupId} closing={closing} />
        </Suspense>
      )}
    </div>
  );
}
