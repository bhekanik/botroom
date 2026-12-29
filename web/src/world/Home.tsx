import { useCallback, useMemo, useState } from 'react';
import { Armchair, BookOpen, Coffee, Compass, Lamp } from 'lucide-react';

import { useWorkspace } from '@/workspace-context';
import { readLast } from '@/workspace-context';
import { conversationOf } from '@/data';
import { useLive, useWarmConversation } from '@/live';
import { rosterBots } from '@/sharing';
import { FaceSchema, seededFace } from '@/faces';
import { cn } from '@/lib';
import { useToast } from '@/components';
import type { Scene } from './scene';
import { RoomBackdrop } from './scenes/RoomBackdrop';

import type { SkyPhase } from './daylight';
import { PHONE_WORLD_MAX, visibleBots } from './home-bots';
import { ROOM_SCENES, roomById, roomForDay } from './scenes/rooms';
import { writeStoredRoom } from './room-choice';
import type { Daylight } from './use-daylight';
import { World, type WorldBot } from './World';
import { Button } from '@/components/ui/button';

export function useWorldBots(): WorldBot[] {
  const { state, faces, activity } = useWorkspace();
  return useMemo(
    () =>
      rosterBots(state).map((bot) => {
        const candidate = faces.get(bot.id);
        const face =
          candidate && FaceSchema.safeParse(candidate).success ? candidate : seededFace(bot.id);
        const current = activity(bot.id);
        const server = bot.activity;
        const talking =
          server?.with &&
          current.state === 'working' &&
          server.state === 'working' &&
          server.chatId === current.chatId
            ? server.with
            : null;
        return {
          id: bot.id,
          name: bot.name,
          face,
          activity: { state: current.state, label: current.label, chatId: current.chatId },
          with: talking,
        };
      }),
    [state, faces, activity],
  );
}

const BUSY_STATES = new Set(['working', 'writing', 'thinking']);

const PHASE_LABEL: Record<SkyPhase, string> = {
  dawn: 'Dawn',
  day: 'Day',
  golden: 'Golden hour',
  dusk: 'Dusk',
  night: 'Night',
};

const ROOM_ICONS: Record<string, typeof Armchair> = {
  lounge: Armchair,
  library: BookOpen,
  kitchen: Coffee,
  studio: Compass,
};

function summary(bots: readonly WorldBot[], needs: number): string {
  const needing = Math.max(needs, bots.filter((bot) => bot.activity.state === 'needs-you').length);
  const busy = bots.filter((bot) => BUSY_STATES.has(bot.activity.state)).length;
  const dreaming = bots.filter((bot) => bot.activity.state === 'dreaming').length;
  const parts: string[] = [];
  if (needing) parts.push(`${needing} ${needing === 1 ? 'thing needs' : 'things need'} you`);
  if (busy) parts.push(`${busy} working`);
  if (dreaming) parts.push(`${dreaming} dreaming`);
  return parts.join(' · ') || 'Everyone is free';
}

export function Home({
  compact,
  daylight,
  initialRoom,
}: {
  compact: boolean;
  daylight: Daylight;
  initialRoom: string | null;
}) {
  const { state, openBot } = useWorkspace();
  const { status, offline } = useLive();
  const warmConversation = useWarmConversation();
  const bots = useWorldBots();
  const { sky, day, clock } = daylight;
  const toast = useToast();
  const [displayedRoom, setDisplayedRoom] = useState<Scene>();
  const [failedRoom, setFailedRoom] = useState<Scene>();
  const [selectedRoom, setSelectedRoom] = useState(initialRoom);
  const [lightsOverride, setLightsOverride] = useState<boolean | null>(null);

  const requested = roomById(selectedRoom) ?? roomForDay(day);
  const scene = displayedRoom ?? requested;
  const lampsOn = lightsOverride ?? sky.lamps;

  function chooseRoom(id: string) {
    setFailedRoom(undefined);
    setSelectedRoom(id);
    if (id === displayedRoom?.variant) writeStoredRoom(id);
  }

  function showRoom(next: Scene) {
    setDisplayedRoom(next);
    if (selectedRoom && next.variant === selectedRoom) writeStoredRoom(selectedRoom);
  }

  function roomFailed() {
    const message = 'Couldn’t load ' + requested.name + '.';
    if (displayedRoom) setSelectedRoom(displayedRoom.variant ?? null);
    else setFailedRoom(requested);
    toast.show(message, {
      label: 'Try again',
      run: () => chooseRoom(requested.variant ?? 'lounge'),
    });
  }

  const toggleLights = useCallback(() => {
    setLightsOverride((current) => !(current ?? sky.lamps));
  }, [sky.lamps]);

  const { shown, hidden } = useMemo(
    () => visibleBots(bots, compact ? PHONE_WORLD_MAX : Infinity),
    [bots, compact],
  );
  const open = useCallback((bot: WorldBot) => openBot(bot.id), [openBot]);
  const warm = useCallback(
    (bot: WorldBot) => {
      const desk = conversationOf(state, bot.id);
      if (desk) void warmConversation(desk.id);
    },
    [state, warmConversation],
  );

  return (
    <section aria-label="Home: your bots" className="relative h-full" data-home>
      {!compact && (
        <HomeHeader
          bots={bots}
          roomDark={scene.variant === 'studio' || sky.light < 0.45}
          roomName={scene.name}
          roomId={requested.variant ?? 'lounge'}
          phase={sky.phase}
          lampsOn={lampsOn}
          onChooseRoom={chooseRoom}
          onToggleLights={toggleLights}
        />
      )}
      <World
        backdrop={
          <RoomBackdrop
            current={displayedRoom}
            next={failedRoom === requested ? undefined : requested}
            onReady={showRoom}
            onFailure={roomFailed}
          />
        }
        bots={shown}
        scene={scene}
        sky={sky}
        clockTime={clock}
        lightsOverride={lightsOverride}
        onToggleLights={toggleLights}
        onOpen={open}
        onWarm={warm}
        still={status === 'down' || offline}
      />
      {hidden > 0 && (
        <p className="pointer-events-none absolute bottom-2 right-3 z-[4000] rounded-full bg-background/80 px-2 py-0.5 text-xs text-muted-foreground">
          +{hidden} more below
        </p>
      )}
    </section>
  );
}

function HomeHeader({
  bots,
  roomDark,
  roomName,
  roomId,
  phase,
  lampsOn,
  onChooseRoom,
  onToggleLights,
}: {
  bots: readonly WorldBot[];
  roomDark: boolean;
  roomName: string;
  roomId: string;
  phase: SkyPhase;
  lampsOn: boolean;
  onChooseRoom: (id: string) => void;
  onToggleLights: () => void;
}) {
  const { state, openBot } = useWorkspace();
  const last = readLast();
  const bot = last ? state.bots.find((b) => b.id === last.botId) : undefined;
  return (
    <header
      className="home-head pointer-events-none absolute inset-x-0 top-0 z-[4000] flex items-start justify-between gap-4 px-8 pt-6"
      data-room-light={roomDark ? 'dark' : 'light'}
    >
      <div>
        <div className="flex items-baseline gap-2.5">
          <h1 className="home-head-title text-lg font-semibold tracking-tight">Home</h1>
          <span className="home-head-meta text-xs font-medium">
            {roomName} · {PHASE_LABEL[phase]}
          </span>
        </div>
        <p className="home-head-summary text-sm" data-home-summary>
          {summary(bots, state.attention?.count ?? 0)}
        </p>
      </div>
      <div className="pointer-events-auto flex items-center gap-2">
        <div className="home-room-bar" role="group" aria-label="Room atmosphere">
          {ROOM_SCENES.map((entry) => {
            const id = entry.variant ?? entry.name.toLowerCase();
            const Icon = ROOM_ICONS[id] ?? Armchair;
            const active = id === roomId;
            return (
              <Button
                key={id}
                aria-pressed={active}
                aria-label={entry.name}
                title={entry.name}
                onClick={() => onChooseRoom(id)}
                variant="bare"
                className={cn('home-room-pill', active && 'is-active')}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            );
          })}
          <span className="home-room-sep" aria-hidden="true" />
          <Button
            aria-pressed={lampsOn}
            aria-label={lampsOn ? 'Turn room lights off' : 'Turn room lights on'}
            title={lampsOn ? 'Lights on' : 'Lights off'}
            onClick={onToggleLights}
            variant="bare"
            className={cn('home-room-pill home-lamp-pill', lampsOn && 'is-lit')}
          >
            <Lamp className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
        {bot && (
          <Button
            onClick={() => openBot(bot.id)}
            variant="bare"
            className="home-continue-btn flex h-8 max-w-[20rem] items-center gap-1.5 rounded-[10px] px-3 text-sm transition-colors duration-[120ms]"
          >
            <span className="home-continue-label">Continue</span>
            <span className="truncate font-medium">{bot.name}</span>
          </Button>
        )}
      </div>
    </header>
  );
}
