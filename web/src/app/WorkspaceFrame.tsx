import { Suspense, useEffect } from 'react';
import { Conversation } from '@/chat';
import { DoctorPage } from '@/doctor';
import { botAccentVars } from '@/faces';
import { GroupPanelSlot, GroupView, NewGroup } from '@/groups';
import { cn } from '@/lib';
import { LogsPage } from '@/activity';
import { BotPanelSlot } from '@/panel';
import { SearchPage } from '@/search';
import { player, PlayerBarSlot } from '@/voice';
import { RAIL_WIDTH, SIDEBAR_WIDTH, useWorkspace, type WorkspaceLayout } from '@/workspace-context';
import { Home } from '@/world';
import { BehindModals } from './BehindModals';
import { FirstRun } from './FirstRun';
import { OpenInApp } from './OpenInApp';
import { Sidebar } from './Sidebar';
import { useDeviceTimezone } from './use-device-timezone';

export function WorkspaceFrame({
  routeId,
  settingsOpen,
  layout,
}: {
  routeId: string;
  settingsOpen: boolean;
  layout: WorkspaceLayout;
}) {
  const { state, bot, faces, narrow, groupId } = useWorkspace();
  useDeviceTimezone();
  useEffect(() => () => player.stop(), []);
  const firstRun = state.bots.length === 0;
  const ownPage =
    routeId === '/search' ||
    routeId === '/logs' ||
    (routeId === '/doctor' && !!state.doctorSettings);
  const home = narrow && !bot && !ownPage && !groupId;
  const showMain = !home || firstRun;
  const face = bot ? faces.get(bot.id) : undefined;
  return (
    <BehindModals settingsOpen={settingsOpen} style={face ? botAccentVars(face.color) : undefined}>
      {showMain && <SkipLink />}
      {!firstRun && <WorkspaceSidebar home={home} layout={layout} />}
      {showMain && <MainArea routeId={routeId} />}
      {!firstRun && <SidePanels groupId={groupId} />}
    </BehindModals>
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
      className="sr-only rounded-[8px] bg-primary px-3 py-2 text-base font-medium text-primary-foreground focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50"
    >
      Skip to content
    </a>
  );
}

function WorkspaceSidebar({ home, layout }: { home: boolean; layout: WorkspaceLayout }) {
  const { narrow } = useWorkspace();
  return (
    <Sidebar
      main={home}
      rail={!narrow && layout.rail}
      railHeld={layout.held}
      className={cn('shrink-0', narrow && (home ? 'w-full' : 'hidden'))}
      style={narrow ? undefined : { width: layout.rail ? RAIL_WIDTH : SIDEBAR_WIDTH }}
      top={
        home ? (
          <Suspense fallback={<div className="h-[40dvh] shrink-0" />}>
            <Home compact className="h-[40dvh] shrink-0" />
          </Suspense>
        ) : undefined
      }
    />
  );
}

function MainArea({ routeId }: { routeId: string }) {
  const { state, bot, groupId } = useWorkspace();
  const ownPage =
    routeId === '/search' ||
    routeId === '/logs' ||
    (routeId === '/doctor' && !!state.doctorSettings);
  const hasComposer =
    state.bots.length > 0 && !ownPage && ((!!groupId && groupId !== 'new') || (!groupId && !!bot));
  return (
    <main id="main" tabIndex={-1} className="outline-none relative flex min-w-0 flex-1 flex-col">
      <OpenInApp />
      <Suspense fallback={<div className="flex-1" />}>
        <CurrentView routeId={routeId} />
      </Suspense>
      {!hasComposer && <PlayerBarSlot docked="bottom" />}
    </main>
  );
}

function CurrentView({ routeId }: { routeId: string }) {
  const { state, bot, groupId } = useWorkspace();
  if (!state.bots.length) return <FirstRun />;
  if (routeId === '/search') return <SearchPage />;
  if (routeId === '/logs') return <LogsPage />;
  if (routeId === '/doctor' && state.doctorSettings) return <DoctorPage />;
  if (groupId === 'new') return <NewGroup />;
  if (groupId) return <GroupView key={groupId} groupId={groupId} />;
  if (bot) return <Conversation key={bot.id} />;
  return <Home className="flex-1" />;
}

function SidePanels({ groupId }: { groupId: string | null }) {
  return (
    <>
      <BotPanelSlot />
      {groupId && groupId !== 'new' && (
        <Suspense fallback={null}>
          <GroupPanelSlot groupId={groupId} />
        </Suspense>
      )}
    </>
  );
}
