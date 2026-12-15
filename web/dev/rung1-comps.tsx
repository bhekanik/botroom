import '../src/lib/zod-config';
import { StrictMode, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowUp,
  ChevronLeft,
  Info,
  MoonStar,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  Users,
} from 'lucide-react';

import type { ActivityState } from '../src/faces/activity';
import { BotFace } from '../src/faces/BotFace';
import { COLOR_HEX, type FaceSpec } from '../src/faces/face-spec';
import { textOn } from '../src/lib/contrast';
import { cn } from '../src/lib/utils';
import '../src/index.css';
import './rung1-comps.css';

const params = new URLSearchParams(location.search);
const board = params.get('board') ?? 'workspace';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.classList.toggle('dark', theme === 'dark');

type BotId = 'butler' | 'chef' | 'dev' | 'budget' | 'pa' | 'jobs';
const BOTS: Record<BotId, { name: string; face: FaceSpec; line: string; shared?: string }> = {
  butler: {
    name: 'ButlerBot',
    face: { v: 1, body: 'squircle', color: 'red', eyes: 'pill', eyeScale: 1 },
    line: 'Filling the Westbridge form',
  },
  chef: {
    name: 'Chef',
    face: { v: 1, body: 'blob', color: 'green', eyes: 'pill', eyeScale: 1 },
    line: 'Thursday is now a 20-minute…',
    shared: 'Shared with Naledi',
  },
  dev: {
    name: 'DevBot',
    face: { v: 1, body: 'pebble', color: 'sky', eyes: 'pill', eyeScale: 1 },
    line: 'Needs you · PR 212',
  },
  budget: {
    name: 'BudgetBot',
    face: { v: 1, body: 'cloud', color: 'violet', eyes: 'pill', eyeScale: 1 },
    line: 'October spending review',
  },
  pa: {
    name: 'PA',
    face: { v: 1, body: 'clover', color: 'tangerine', eyes: 'pill', eyeScale: 1 },
    line: 'Friday wrap-up email',
  },
  jobs: {
    name: 'Job Finder',
    face: { v: 1, body: 'drop', color: 'indigo', eyes: 'pill', eyeScale: 1 },
    line: 'Nothing yet',
  },
};
const ROSTER: BotId[] = ['butler', 'chef', 'dev', 'budget', 'pa'];
const ROSTER_WITH_NEW: BotId[] = [...ROSTER, 'jobs'];

const accent = (bot: BotId) => {
  const hex = COLOR_HEX[BOTS[bot].face.color];
  return { '--bot': hex, '--bot-foreground': textOn(hex) } as CSSProperties;
};

function Face({
  bot,
  size,
  state = 'idle',
  className,
}: {
  bot: BotId;
  size: number;
  state?: ActivityState;
  className?: string;
}) {
  return (
    <span data-bot={bot} className={cn('inline-flex shrink-0', className)}>
      <BotFace
        face={BOTS[bot].face}
        state={state}
        size={size}
        label={`${BOTS[bot].name}, ${state}`}
      />
    </span>
  );
}

function Initials({ size = 32 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full bg-accent text-xs font-medium tracking-wide text-muted-foreground"
      style={{ width: size, height: size }}
    >
      BK
    </span>
  );
}

function BotRow({
  id,
  selected,
  working,
  count,
  line,
}: {
  id: BotId;
  selected?: boolean;
  working?: boolean;
  count?: number;
  line?: string;
}) {
  const bot = BOTS[id];
  return (
    <div className="relative">
      {selected && (
        <span
          aria-hidden
          className="absolute -left-3 top-3 h-[28px] w-[3px] rounded-r-full"
          style={{ backgroundColor: COLOR_HEX[bot.face.color] }}
        />
      )}
      <button
        type="button"
        aria-current={selected ? 'page' : undefined}
        className={cn(
          'flex h-[52px] w-full items-center gap-3 rounded-[10px] px-2.5 text-left',
          selected && 'bg-sidebar-accent',
        )}
      >
        <Face bot={id} size={32} state={working ? 'working' : 'idle'} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-base font-medium">{bot.name}</span>
            {bot.shared && (
              <Users
                aria-label={bot.shared}
                className="size-3 shrink-0 text-muted-foreground"
                strokeWidth={2}
              />
            )}
          </span>
          <span className="truncate text-sm text-muted-foreground">{line ?? bot.line}</span>
        </span>
        {count ? (
          <span
            aria-label={`${count} waiting`}
            className="flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground px-1.5 text-xs font-medium text-background"
          >
            {count}
          </span>
        ) : null}
      </button>
    </div>
  );
}

function Roster({
  selected,
  roster = ROSTER,
  className,
}: {
  selected?: BotId;
  roster?: BotId[];
  className?: string;
}) {
  return (
    <div className={cn('min-h-0 flex-1 overflow-hidden px-3 pb-3 pt-1', className)}>
      {roster.map((id) => (
        <BotRow
          key={id}
          id={id}
          selected={selected === id}
          working={id === 'butler'}
          count={id === 'dev' ? 1 : undefined}
          line={id === 'butler' ? 'Filling the Westbridge form' : undefined}
        />
      ))}
      <div className="flex h-8 items-end px-2.5 pb-1.5 pt-3">
        <h2 className="flex-1 text-xs font-medium text-muted-foreground">Groups</h2>
      </div>
      <div className="relative">
        <button
          type="button"
          className="flex h-[52px] w-full items-center gap-3 rounded-[10px] px-2.5 text-left"
        >
          <Face bot="chef" size={32} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-base font-medium">Weekend at Mum’s</span>
            <span className="truncate text-sm text-muted-foreground">Naledi: Thursday works</span>
          </span>
        </button>
      </div>
    </div>
  );
}

function SidebarTop({ phone = false }: { phone?: boolean }) {
  return (
    <>
      <div className="flex h-14 shrink-0 items-center gap-1 px-3">
        <button
          type="button"
          className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] pl-2.5 pr-2 text-base text-muted-foreground"
        >
          <Search aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
          <span className="flex-1 text-left">Search</span>
          {!phone && (
            <span aria-hidden className="text-xs text-muted-foreground/80">
              ⌘K
            </span>
          )}
        </button>
        <button
          type="button"
          aria-label="New"
          className="flex size-9 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground"
        >
          <Plus className="size-4" strokeWidth={1.75} />
        </button>
      </div>
      <div className="px-3 pb-1">
        <button
          type="button"
          className="flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-base text-foreground"
        >
          <span aria-hidden className="size-2 rounded-full bg-foreground/80" />
          <span className="flex-1 text-left">Needs you</span>
          <span className="tabular text-sm text-muted-foreground">1</span>
        </button>
      </div>
    </>
  );
}

function AccountRow() {
  return (
    <div className="flex h-16 shrink-0 items-center gap-2 px-3">
      <button
        type="button"
        className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-1.5 text-left"
      >
        <Initials />
        <span className="min-w-0 flex-1 truncate text-base">Bhekani</span>
        <MoreHorizontal
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
      </button>
      <button
        type="button"
        aria-label="Settings"
        className="flex size-9 items-center justify-center rounded-[10px] text-muted-foreground"
      >
        <Settings className="size-4" strokeWidth={1.75} />
      </button>
    </div>
  );
}

function Sidebar({
  selected,
  roster,
  className,
}: {
  selected?: BotId;
  roster?: BotId[];
  className?: string;
}) {
  return (
    <aside
      aria-label="Bots and groups"
      className={cn(
        'flex h-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground',
        className,
      )}
    >
      <SidebarTop />
      <Roster selected={selected} roster={roster} />
      <AccountRow />
    </aside>
  );
}

function Header({
  bot,
  narrow = false,
  panelOpen = false,
}: {
  bot: BotId;
  narrow?: boolean;
  panelOpen?: boolean;
}) {
  return (
    <header
      className={cn(
        'absolute inset-x-0 top-0 z-20 flex h-16 items-center justify-center px-3',
        narrow && 'border-b border-border bg-background',
      )}
    >
      {narrow && (
        <button
          type="button"
          aria-label="Back to bots"
          className="absolute left-2 flex size-9 items-center justify-center rounded-full text-muted-foreground"
        >
          <ChevronLeft className="size-5" strokeWidth={1.75} />
        </button>
      )}
      <div className="flex h-10 max-w-[min(560px,calc(100%-112px))] items-center rounded-full border border-border bg-card pl-1.5 pr-1 shadow-float">
        <button
          type="button"
          aria-label={`${BOTS[bot].name} details`}
          className="flex shrink-0 items-center gap-2 rounded-full pr-3"
        >
          <Face bot={bot} size={28} />
          <span className="max-w-40 truncate text-base font-medium">{BOTS[bot].name}</span>
        </button>
      </div>
      <button
        type="button"
        aria-label="Bot panel"
        aria-pressed={panelOpen}
        className={cn(
          'absolute right-3 flex size-9 items-center justify-center rounded-full text-muted-foreground',
          panelOpen && 'bg-accent text-foreground',
        )}
      >
        <Info className="size-4" strokeWidth={1.75} />
      </button>
    </header>
  );
}

function Day({ label }: { label: string }) {
  return (
    <div role="separator" className="flex justify-center pb-2 pt-6">
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

function Mine({ children, bot }: { children: ReactNode; bot: BotId }) {
  return (
    <div className="flex flex-col items-end gap-1 pt-3">
      <div
        className="max-w-[80%] rounded-[18px] bg-bot px-4 py-2.5 text-body text-bot-foreground"
        style={accent(bot)}
      >
        {children}
      </div>
    </div>
  );
}

function BotSays({
  bot,
  children,
  state = 'idle',
}: {
  bot: BotId;
  children: ReactNode;
  state?: ActivityState;
}) {
  return (
    <article aria-label={`${BOTS[bot].name} said`} className="flex gap-3 pt-4">
      <div className="w-5 shrink-0 pt-[22px]">
        <Face bot={bot} size={20} state={state} />
      </div>
      <div className="min-w-0 flex-1">
        <span className="block pb-1 text-xs font-medium text-muted-foreground">
          {BOTS[bot].name}
        </span>
        <div className="prose-bot text-body text-foreground">{children}</div>
      </div>
    </article>
  );
}

function Transcript() {
  return (
    <>
      <Day label="Today" />
      <Mine bot="butler">Submit the Westbridge registration. The form is in Drive.</Mine>
      <BotSays bot="butler">
        <p>
          Found the form in Drive. I’ll fill it from your details and show you the final page before
          anything is sent.
        </p>
      </BotSays>
      <BotSays bot="butler" state="working">
        <p>Filling the Westbridge form. Page 2 of 4.</p>
      </BotSays>
    </>
  );
}

function StatusLine({
  bot,
  state,
  text,
  elapsed,
}: {
  bot: BotId;
  state: ActivityState;
  text: string;
  elapsed?: string;
}) {
  return (
    <div className="mx-auto flex h-9 w-full max-w-[720px] items-center gap-2.5 px-4">
      <Face bot={bot} size={20} state={state} />
      <span role="status" className="min-w-0 truncate text-sm text-muted-foreground">
        {text}
      </span>
      {elapsed && <span className="tabular text-xs text-muted-foreground/80">{elapsed}</span>}
    </div>
  );
}

function Composer({ bot, focused = false }: { bot: BotId; focused?: boolean }) {
  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pb-3" style={accent(bot)}>
      <div
        className={cn(
          'rounded-[20px] border border-border bg-card',
          focused && 'ring-2 ring-ring/60',
        )}
      >
        <p className="min-h-[44px] px-4 pb-1 pt-3 text-body text-muted-foreground">
          Message {BOTS[bot].name}
        </p>
        <div className="flex h-12 items-center gap-1 px-2 pb-1">
          <button
            type="button"
            aria-label="Add"
            className="flex size-9 items-center justify-center rounded-full text-muted-foreground"
          >
            <Plus className="size-[18px]" strokeWidth={1.75} />
          </button>
          <span className="flex-1" />
          <button
            type="button"
            aria-label="Send"
            className="flex size-9 items-center justify-center rounded-full bg-bot text-bot-foreground opacity-40"
          >
            <ArrowUp className="size-[18px]" strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
}

const STARTERS = [
  'Find roles that match my CV',
  'Draft the cover letter for Acme',
  'Check on the Stripe application',
];

function EmptyConversation({ bot, phone = false }: { bot: BotId; phone?: boolean }) {
  return (
    <div
      className={cn(
        'flex min-h-full flex-col items-center justify-center text-center',
        phone ? 'px-5 pb-6 pt-8' : 'px-4 pb-10 pt-20',
      )}
    >
      <Face bot={bot} size={160} state="idle" />
      <h2 className="mt-7 text-2xl font-semibold tracking-tight">
        What should {BOTS[bot].name} do?
      </h2>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {STARTERS.map((label) => (
          <button
            key={label}
            type="button"
            className="h-9 rounded-full border border-input px-4 text-sm text-foreground"
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function PaletteRow({
  bot,
  label,
  hint,
  glyph,
  selected,
}: {
  bot?: BotId;
  label: ReactNode;
  hint?: string;
  glyph?: ReactNode;
  selected?: boolean;
}) {
  return (
    <div
      role="option"
      aria-selected={!!selected}
      className={cn(
        'flex h-10 items-center gap-2.5 rounded-[8px] px-2.5 text-base',
        selected && 'bg-accent',
      )}
    >
      <span
        aria-hidden
        className="flex size-5 shrink-0 items-center justify-center text-muted-foreground"
      >
        {bot ? <Face bot={bot} size={20} /> : glyph}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="max-w-[45%] truncate text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

function Group({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={heading} className="px-1.5 pb-1">
      <div className="px-2.5 pb-1 pt-2 text-xs font-medium text-muted-foreground">{heading}</div>
      {children}
    </div>
  );
}

function Palette({ width = 560 }: { width?: number }) {
  return (
    <dialog
      open
      aria-label="Search Botroom"
      className="m-0 absolute left-1/2 z-50 -translate-x-1/2 overflow-hidden rounded-[14px] border border-border bg-popover text-popover-foreground shadow-float"
      style={{ top: '18%', width }}
    >
      <div className="flex h-12 items-center gap-2.5 border-b border-border px-3.5">
        <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <span className="flex-1 text-base text-foreground">
          butler
          <span aria-hidden className="ml-px inline-block h-4 w-px translate-y-0.5 bg-foreground" />
        </span>
      </div>
      <div role="listbox" className="pb-1.5">
        <Group heading="Bots">
          <PaletteRow bot="butler" label="ButlerBot" hint="Filling the Westbridge form" selected />
        </Group>
        <Group heading="Actions">
          <PaletteRow bot="butler" label="Dream now (ButlerBot)" />
          <PaletteRow
            glyph={<MoonStar className="size-4" strokeWidth={1.75} />}
            label="Dream all bots"
          />
        </Group>
      </div>
    </dialog>
  );
}

function Desktop({ children, sidebar }: { children: ReactNode; sidebar: ReactNode }) {
  return (
    <div data-artboard className="comp-desktop flex bg-background text-foreground">
      {sidebar}
      {children}
    </div>
  );
}

function Workspace({ mode }: { mode: 'chat' | 'empty' | 'palette' }) {
  const empty = mode === 'empty';
  const bot: BotId = empty ? 'jobs' : 'butler';
  return (
    <Desktop
      sidebar={
        <Sidebar
          className="comp-sidebar"
          selected={bot}
          roster={empty ? ROSTER_WITH_NEW : ROSTER}
        />
      }
    >
      <main className="relative flex min-w-0 flex-1 flex-col">
        <Header bot={bot} />
        {empty ? (
          <div className="mt-16 flex min-h-0 flex-1 flex-col">
            <EmptyConversation bot={bot} />
          </div>
        ) : (
          <>
            <div className="mt-16 flex min-h-0 flex-1 flex-col justify-end overflow-hidden">
              <div className="mx-auto flex w-full max-w-[720px] flex-col px-6 pb-4">
                <Transcript />
              </div>
            </div>
            <StatusLine
              bot="butler"
              state="working"
              text="Filling the Westbridge form"
              elapsed="1m 12s"
            />
          </>
        )}
        <Composer bot={bot} focused={empty} />
      </main>
      {mode === 'palette' && (
        <>
          <div className="comp-scrim" />
          <Palette />
        </>
      )}
    </Desktop>
  );
}

function PhoneFrame({ children }: { children: ReactNode }) {
  return (
    <div data-artboard className="comp-phone flex flex-col bg-background text-foreground">
      <div className="h-[47px] shrink-0" />
      {children}
    </div>
  );
}

function RoomStrip() {
  const standing: [BotId, ActivityState][] = [
    ['butler', 'working'],
    ['dev', 'waiting'],
    ['pa', 'idle'],
    ['budget', 'idle'],
  ];
  return (
    <div
      aria-label="The room"
      className="relative mx-3 mt-1 flex h-[300px] shrink-0 items-end justify-around overflow-hidden rounded-[14px] border border-border bg-card px-4 pb-8"
    >
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-16 bg-accent" />
      {standing.map(([id, state]) => (
        <span key={id} className="relative flex flex-col items-center gap-1.5">
          {id === 'dev' && (
            <span className="absolute -top-9 whitespace-nowrap rounded-full border border-border bg-background px-2.5 py-1 text-xs">
              Needs your approval
            </span>
          )}
          <Face bot={id} size={52} state={state} />
        </span>
      ))}
    </div>
  );
}

function PhoneHome() {
  return (
    <PhoneFrame>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <SidebarTop phone />
        <RoomStrip />
        <Roster />
        <AccountRow />
      </div>
    </PhoneFrame>
  );
}

function PhoneChat() {
  return (
    <PhoneFrame>
      <div className="relative h-16 shrink-0">
        <Header bot="butler" narrow />
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden">
        <div className="flex flex-col px-4 pb-3">
          <Transcript />
        </div>
      </div>
      <StatusLine
        bot="butler"
        state="working"
        text="Filling the Westbridge form"
        elapsed="1m 12s"
      />
      <div className="pb-[22px]">
        <Composer bot="butler" />
      </div>
    </PhoneFrame>
  );
}

function PhoneEmpty() {
  return (
    <PhoneFrame>
      <div className="relative h-16 shrink-0">
        <Header bot="jobs" narrow />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <EmptyConversation bot="jobs" phone />
      </div>
      <div className="pb-[22px]">
        <Composer bot="jobs" focused />
      </div>
    </PhoneFrame>
  );
}

function PhonePalette() {
  return (
    <PhoneFrame>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <SidebarTop phone />
        <Roster />
      </div>
      <div className="comp-scrim" />
      <Palette width={358} />
    </PhoneFrame>
  );
}

function App() {
  switch (board) {
    case 'empty':
      return <Workspace mode="empty" />;
    case 'palette':
      return <Workspace mode="palette" />;
    case 'phone-home':
      return <PhoneHome />;
    case 'phone-chat':
      return <PhoneChat />;
    case 'phone-empty':
      return <PhoneEmpty />;
    case 'phone-palette':
      return <PhonePalette />;
    default:
      return <Workspace mode="chat" />;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
