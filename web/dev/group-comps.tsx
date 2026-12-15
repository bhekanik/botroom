import '../src/lib/zod-config';
import { StrictMode, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Archive,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Info,
  Lock,
  MoreHorizontal,
  Pin,
  Plus,
  Search,
  SquarePen,
  Users,
  X,
} from 'lucide-react';

import type { ActivityState } from '../src/faces/activity';
import { BotFace } from '../src/faces/BotFace';
import { COLOR_HEX, type FaceSpec } from '../src/faces/face-spec';
import { textOn } from '../src/lib/contrast';
import { cn } from '../src/lib/utils';
import '../src/index.css';
import './group-comps.css';
import { installExporter } from './canvas-export';

const params = new URLSearchParams(location.search);
const board = params.get('board') ?? 'chat';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.classList.toggle('dark', theme === 'dark');

type BotId = 'chef' | 'butler' | 'dev' | 'budget' | 'pa' | 'planner';
const BOTS: Record<BotId, { name: string; face: FaceSpec; line: string; shared?: string }> = {
  chef: {
    name: 'Chef',
    face: { v: 1, body: 'blob', color: 'green', eyes: 'pill', eyeScale: 1 },
    line: 'Weekly meal plans',
    shared: 'Shared with Naledi',
  },
  butler: {
    name: 'ButlerBot',
    face: { v: 1, body: 'squircle', color: 'red', eyes: 'pill', eyeScale: 1 },
    line: 'Council tax registration',
  },
  dev: {
    name: 'DevBot',
    face: { v: 1, body: 'pebble', color: 'sky', eyes: 'pill', eyeScale: 1 },
    line: 'Fix the flaky login test',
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
  planner: {
    name: 'Planner',
    face: { v: 1, body: 'drop', color: 'indigo', eyes: 'pill', eyeScale: 1 },
    line: 'Trip to Durban',
  },
};
const ROSTER: BotId[] = ['chef', 'butler', 'dev', 'budget', 'pa'];

type Group = {
  id: string;
  name: string;
  bots: BotId[];
  line: string;
  unread?: number;
  kept?: boolean;
  selected?: boolean;
};
const GROUPS: Group[] = [
  {
    id: 'weekend',
    name: 'Weekend at Mum’s',
    bots: ['chef'],
    line: 'Chef: Thursday is now a 20-minute…',
  },
  {
    id: 'house',
    name: 'House admin',
    bots: ['butler', 'budget'],
    line: 'Naledi: Paid the water bill',
    unread: 2,
    kept: true,
  },
  { id: 'gift', name: 'Gift for Dad', bots: ['pa'], line: 'PA: Three ideas under £60' },
];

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

function Initials({
  who,
  size = 32,
  className,
}: {
  who: 'BK' | 'NM';
  size?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full bg-accent font-medium tracking-wide text-muted-foreground',
        size <= 24 ? 'text-[9px]' : 'text-xs',
        className,
      )}
      style={{ width: size, height: size }}
    >
      {who}
    </span>
  );
}

function GroupFaces({ bots, size }: { bots: BotId[]; size: number }) {
  const shown = bots.slice(0, 2);
  if (shown.length === 1) return <Face bot={shown[0]!} size={size} />;
  const small = Math.round(size * 0.78);
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      <span className="absolute left-0 top-0">
        <Face bot={shown[0]!} size={small} />
      </span>
      <span className="absolute bottom-0 right-0">
        <Face bot={shown[1]!} size={small} />
      </span>
    </span>
  );
}

function Toggle({ on, label }: { on: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={cn('relative h-5 w-9 shrink-0 rounded-full', on ? 'bg-foreground' : 'bg-input')}
    >
      <span
        className={cn(
          'absolute top-0.5 size-4 rounded-full bg-background shadow-sm',
          on ? 'left-[18px]' : 'left-0.5',
        )}
      />
    </button>
  );
}

function Mention({ bot }: { bot: BotId }) {
  return (
    <span className="mention font-medium" style={accent(bot)}>
      @{BOTS[bot].name}
    </span>
  );
}

function Sidebar({
  selectedGroup,
  selectedBot,
  menu = false,
  tidiedOpen = false,
  chefShared = true,
  className,
}: {
  selectedGroup?: string;
  selectedBot?: BotId;
  menu?: boolean;
  tidiedOpen?: boolean;
  chefShared?: boolean;
  className?: string;
}) {
  return (
    <aside
      aria-label="Bots and groups"
      className={cn(
        'comp-sidebar relative flex h-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground',
        className,
      )}
    >
      <div className="flex h-14 shrink-0 items-center gap-1 px-3">
        <button
          type="button"
          className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] pl-2.5 pr-2 text-base text-muted-foreground"
        >
          <Search aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
          <span className="flex-1 text-left">Search</span>
          <span aria-hidden className="text-xs text-muted-foreground/80">
            ⌘K
          </span>
        </button>
        <button
          type="button"
          aria-label="New"
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground',
            menu && 'bg-sidebar-accent text-foreground',
          )}
        >
          <Plus className="size-4" strokeWidth={1.75} />
        </button>
      </div>
      {menu && (
        <div className="absolute right-2 top-12 z-30 w-56 rounded-[12px] border border-border bg-popover p-1.5 shadow-float">
          <button
            type="button"
            className="flex h-9 w-full items-center gap-2.5 rounded-[8px] bg-accent px-2 text-base"
          >
            <SquarePen aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
            <span className="flex-1 text-left">New bot</span>
            <span className="text-xs text-muted-foreground">⌘N</span>
          </button>
          <button
            type="button"
            className="flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2 text-base"
          >
            <Users aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
            <span className="flex-1 text-left">New group</span>
            <span className="text-xs text-muted-foreground">⇧⌘N</span>
          </button>
        </div>
      )}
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
      <div className="min-h-0 flex-1 overflow-hidden px-3 pb-3 pt-1">
        {ROSTER.map((id) => {
          const bot = BOTS[id];
          const selected = selectedBot === id;
          return (
            <div key={id} className="relative">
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
                <Face bot={id} size={32} state={id === 'dev' ? 'working' : 'idle'} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-base font-medium">{bot.name}</span>
                    {bot.shared && (id !== 'chef' || chefShared) && (
                      <Users
                        aria-label={bot.shared}
                        className="size-3 shrink-0 text-muted-foreground"
                        strokeWidth={2}
                      />
                    )}
                  </span>
                  <span className="truncate text-sm text-muted-foreground">
                    {id === 'dev' ? 'Running the test suite' : bot.line}
                  </span>
                </span>
                {id === 'butler' && (
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground px-1.5 text-xs font-medium text-background">
                    1
                  </span>
                )}
              </button>
            </div>
          );
        })}

        <div className="flex h-8 items-end px-2.5 pb-1.5 pt-3">
          <h2 className="flex-1 text-xs font-medium text-muted-foreground">Groups</h2>
        </div>
        {GROUPS.map((group) => {
          const selected = selectedGroup === group.id;
          return (
            <div key={group.id} className="relative">
              {selected && (
                <span
                  aria-hidden
                  className="absolute -left-3 top-3 h-[28px] w-[3px] rounded-r-full bg-foreground/70"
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
                <GroupFaces bots={group.bots} size={32} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-base font-medium">{group.name}</span>
                    {group.kept && (
                      <Pin
                        aria-label="Kept"
                        className="size-3 shrink-0 text-muted-foreground"
                        strokeWidth={2}
                      />
                    )}
                  </span>
                  <span
                    className={cn(
                      'truncate text-sm',
                      group.unread ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {group.line}
                  </span>
                </span>
                {group.unread && (
                  <span
                    aria-label={`${group.unread} unread`}
                    className="size-2 shrink-0 rounded-full bg-info"
                  />
                )}
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="flex h-8 w-full items-center gap-3 rounded-[8px] pl-2.5 pr-2 text-left text-xs text-muted-foreground"
        >
          <span aria-hidden className="flex w-8 shrink-0 justify-center">
            <Archive className="size-3.5" strokeWidth={1.75} />
          </span>
          <span className="flex-1">Tidied groups (2)</span>
          <ChevronRight
            aria-hidden
            className={cn('size-3.5', tidiedOpen && 'rotate-90')}
            strokeWidth={1.75}
          />
        </button>
        {tidiedOpen && (
          <ul className="flex flex-col gap-px pb-2">
            {[
              ['School run swap', '2d'],
              ['Fix the boiler', '9d'],
            ].map(([name, ago]) => (
              <li key={name}>
                <button
                  type="button"
                  className="flex h-8 w-full items-center gap-3 rounded-[8px] pl-2.5 pr-2 text-left text-sm text-muted-foreground"
                >
                  <span aria-hidden className="w-8 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  <span className="tabular text-xs">{ago}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex h-16 shrink-0 items-center gap-2 px-3">
        <button
          type="button"
          className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-1.5 text-left"
        >
          <Initials who="BK" />
          <span className="min-w-0 flex-1 truncate text-base">Bhekani</span>
          <MoreHorizontal
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
        </button>
      </div>
    </aside>
  );
}

function Day({ label }: { label: string }) {
  return (
    <div role="separator" className="flex justify-center pb-2 pt-6">
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

function Mine({ children, bot }: { children: ReactNode; bot?: BotId }) {
  return (
    <div className="flex flex-col items-end gap-1 pt-3">
      <div
        className={cn(
          'max-w-[80%] rounded-[18px] px-4 py-2.5 text-body',
          bot ? 'bg-bot text-bot-foreground' : 'bg-card text-foreground',
        )}
        style={bot ? accent(bot) : undefined}
      >
        {children}
      </div>
    </div>
  );
}

function Theirs({
  who,
  name,
  children,
  first = true,
}: {
  who: 'NM';
  name: string;
  children: ReactNode;
  first?: boolean;
}) {
  return (
    <div className={cn('flex gap-3', first ? 'pt-4' : 'pt-1.5')}>
      <div className="w-5 shrink-0 pt-[22px]">{first && <Initials who={who} size={20} />}</div>
      <div className="flex min-w-0 max-w-[80%] flex-col items-start gap-1">
        {first && <span className="pl-1 text-xs font-medium text-muted-foreground">{name}</span>}
        <div className="rounded-[18px] border border-border bg-card px-4 py-2.5 text-body text-foreground">
          {children}
        </div>
      </div>
    </div>
  );
}

function BotSays({
  bot,
  children,
  first = true,
  state = 'idle',
}: {
  bot: BotId;
  children: ReactNode;
  first?: boolean;
  state?: ActivityState;
}) {
  return (
    <article
      aria-label={`${BOTS[bot].name} said`}
      className={cn('flex gap-3', first ? 'pt-4' : 'pt-2')}
    >
      <div className="w-5 shrink-0 pt-[22px]">
        {first && <Face bot={bot} size={20} state={state} />}
      </div>
      <div className="min-w-0 flex-1">
        {first && (
          <span className="block pb-1 text-xs font-medium text-muted-foreground">
            {BOTS[bot].name}
          </span>
        )}
        <div className="prose-bot text-body text-foreground">{children}</div>
      </div>
    </article>
  );
}

function Steps({ text }: { text: string }) {
  return (
    <div className="flex gap-3 pt-2">
      <div className="w-5 shrink-0" />
      <button
        type="button"
        className="flex h-7 items-center gap-1.5 rounded-md text-sm text-muted-foreground"
      >
        <ChevronRight aria-hidden className="size-3.5" strokeWidth={1.75} />
        {text}
      </button>
    </div>
  );
}

function SystemLine({ text }: { text: string }) {
  return <p className="pt-4 text-center text-xs text-muted-foreground">{text}</p>;
}

function WaitingCard({ narrow = false }: { narrow?: boolean }) {
  return (
    <div className="flex gap-3 pt-4">
      {!narrow && <div className="w-5 shrink-0" />}
      <div className="min-w-0 flex-1 rounded-[14px] border border-border bg-card px-4 py-3.5">
        <div className="flex items-center gap-2">
          <Face bot="chef" size={20} state="waiting" />
          <p className="text-base font-medium text-foreground">Chef is waiting for Naledi</p>
        </div>
        <p className="mt-1.5 text-sm text-muted-foreground">
          To use Naledi’s computer for the next step. Only she sees the details and decides.
        </p>
      </div>
    </div>
  );
}

function WeekPlan() {
  return (
    <>
      <p>Here’s the week. Saturday to Monday is for four, and everything is pork-free:</p>
      <ul className="sm:grid sm:grid-flow-col sm:grid-rows-4 sm:gap-x-6">
        <li>
          <b>Mon</b> chickpea and spinach curry
        </li>
        <li>
          <b>Tue</b> salmon traybake with greens
        </li>
        <li>
          <b>Wed</b> chicken fajitas
        </li>
        <li>
          <b>Thu</b> mushroom risotto
        </li>
        <li>
          <b>Fri</b> homemade pizza
        </li>
        <li>
          <b>Sat</b> slow-cooked beef stew
        </li>
        <li>
          <b>Sun</b> roast chicken with all the trimmings
        </li>
      </ul>
      <p>Want a shopping list too?</p>
    </>
  );
}

function WeekendTranscript({ narrow = false }: { narrow?: boolean }) {
  return (
    <>
      <Day label="Today" />
      <SystemLine text="Bhekani started this group with Naledi and Chef" />
      <Theirs who="NM" name="Naledi">
        Can we sort meals for next week? Mum’s with us Saturday to Monday.
      </Theirs>
      <Mine bot="chef">
        <span className="font-medium">@Chef</span> plan dinners for the week. Four of us from
        Saturday, and Mum doesn’t eat pork.
      </Mine>
      <BotSays bot="chef">
        <WeekPlan />
      </BotSays>
      <Theirs who="NM" name="Naledi">
        <Mention bot="chef" /> swap Thursday for something under 30 minutes. And yes, the list
        please
      </Theirs>
      <BotSays bot="chef">
        <p>
          Thursday is now a 20-minute prawn stir-fry. The shopping list has 31 items, grouped by
          aisle.
        </p>
      </BotSays>
      <Steps text="Worked · 2 steps · Made a shopping list" />
      <WaitingCard narrow={narrow} />
    </>
  );
}

function GroupHeader({
  name,
  bots,
  narrow = false,
  panelOpen = false,
}: {
  name: string;
  bots: BotId[];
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
          aria-label="Back"
          className="absolute left-2 flex size-9 items-center justify-center rounded-full text-muted-foreground"
        >
          <ChevronLeft className="size-5" strokeWidth={1.75} />
        </button>
      )}
      <div className="flex h-10 max-w-[min(560px,calc(100%-112px))] items-center gap-1 rounded-full border border-border bg-card pl-1.5 pr-1 shadow-float">
        <button type="button" className="flex min-w-0 items-center gap-2 rounded-full pr-1">
          <GroupFaces bots={bots} size={28} />
          <span className="min-w-0 truncate text-base font-medium">{name}</span>
          <ChevronDown
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
        </button>
        {!narrow && (
          <span aria-label="Bhekani and Naledi" className="flex items-center pl-1.5 pr-1.5">
            <Initials who="BK" size={22} />
            <Initials who="NM" size={22} className="ml-0.5" />
          </span>
        )}
      </div>
      <button
        type="button"
        aria-label="Group panel"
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

function ToChip({ bot }: { bot: BotId }) {
  return (
    <span className="flex h-7 items-center gap-1.5 rounded-full bg-accent pl-1 pr-1 text-sm text-foreground">
      <Face bot={bot} size={20} />
      <span className="font-medium">{BOTS[bot].name}</span>
      <button
        type="button"
        aria-label={`Stop addressing ${BOTS[bot].name}`}
        className="flex size-5 items-center justify-center rounded-full text-muted-foreground"
      >
        <X className="size-3" strokeWidth={2} />
      </button>
    </span>
  );
}

function Composer({
  placeholder,
  to,
  hint,
  botAccent,
}: {
  placeholder: string;
  to?: BotId;
  hint?: string;
  botAccent?: BotId;
}) {
  return (
    <div
      className="mx-auto w-full max-w-[760px] px-4 pb-3"
      style={botAccent ? accent(botAccent) : undefined}
    >
      <div className="rounded-[20px] border border-border bg-card">
        <div className="flex items-center gap-2 px-3 pt-2.5">
          <span className="text-sm text-muted-foreground">To</span>
          {to ? (
            <ToChip bot={to} />
          ) : (
            <span className="h-7 text-sm leading-7 text-muted-foreground">
              People only · type @ to ask a bot
            </span>
          )}
        </div>
        <p className="min-h-[44px] px-4 pb-1 pt-2 text-body text-muted-foreground">{placeholder}</p>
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
            className={cn(
              'flex size-9 items-center justify-center rounded-full',
              botAccent
                ? 'bg-bot text-bot-foreground opacity-40'
                : 'bg-foreground text-background opacity-40',
            )}
          >
            <ArrowUp className="size-[18px]" strokeWidth={2} />
          </button>
        </div>
      </div>
      {hint && <p className="mt-2 px-2 text-center text-xs text-muted-foreground">{hint}</p>}
    </div>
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

function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-border px-5 py-4">
      <h2 className="pb-2 text-xs font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

function GroupPanel() {
  return (
    <aside
      aria-label="Group"
      className="comp-panel flex h-full flex-col border-l border-border bg-background"
    >
      <div className="flex h-14 items-center justify-end px-3">
        <button
          type="button"
          aria-label="Close group panel"
          className="flex size-9 items-center justify-center rounded-full text-muted-foreground"
        >
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </div>
      <div className="flex flex-col items-center gap-2 px-5 pb-5">
        <GroupFaces bots={['chef']} size={72} />
        <h2 className="pt-1 text-lg font-semibold text-foreground">Weekend at Mum’s</h2>
        <p className="text-sm text-muted-foreground">2 people · 1 bot · started today</p>
      </div>
      <PanelSection title="People">
        <div className="flex h-11 items-center gap-3">
          <Initials who="BK" size={28} />
          <span className="flex-1 text-base text-foreground">Bhekani</span>
          <span className="text-sm text-muted-foreground">You · Owner</span>
        </div>
        <div className="flex h-11 items-center gap-3">
          <Initials who="NM" size={28} />
          <span className="flex-1 text-base text-foreground">Naledi</span>
          <button
            type="button"
            aria-label="Naledi options"
            className="flex size-8 items-center justify-center rounded-md text-muted-foreground"
          >
            <MoreHorizontal className="size-4" strokeWidth={1.75} />
          </button>
        </div>
      </PanelSection>
      <PanelSection title="Bots">
        <div className="flex h-11 items-center gap-3">
          <Face bot="chef" size={28} />
          <span className="flex-1 text-base text-foreground">Chef</span>
          <span className="text-sm text-muted-foreground">Yours · shared</span>
        </div>
        <button
          type="button"
          className="flex h-9 w-full items-center gap-3 rounded-[8px] text-left text-sm text-muted-foreground"
        >
          <span aria-hidden className="flex size-7 items-center justify-center">
            <Plus className="size-4" strokeWidth={1.75} />
          </span>
          Add a bot
        </button>
      </PanelSection>
      <PanelSection title="Keeping">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-base text-foreground">Keep this group</span>
            <span className="text-sm text-muted-foreground">
              Off: tidied after 3 quiet days, or a day after its work is done. Tidied groups can be
              restored for 30 days.
            </span>
          </div>
          <Toggle on={false} label="Keep this group" />
        </div>
      </PanelSection>
      <PanelSection title="Runs and costs">
        <p className="text-sm text-muted-foreground">
          Whoever asks a bot pays for that run, and any work runs on their own computers.
        </p>
      </PanelSection>
      <div className="mt-auto flex gap-2 border-t border-border px-5 py-4">
        <button
          type="button"
          className="h-9 flex-1 rounded-[8px] border border-border text-sm text-foreground"
        >
          Leave group
        </button>
      </div>
    </aside>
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

function GroupChat({ panel = false }: { panel?: boolean }) {
  return (
    <Desktop sidebar={<Sidebar selectedGroup="weekend" />}>
      <main className="relative flex min-w-0 flex-1 flex-col">
        <GroupHeader name="Weekend at Mum’s" bots={['chef']} panelOpen={panel} />
        <div className="mt-16 flex min-h-0 flex-1 flex-col justify-end overflow-hidden">
          <div className="mx-auto flex w-full max-w-[720px] flex-col px-6 pb-4">
            <WeekendTranscript />
          </div>
        </div>
        <StatusLine bot="chef" state="waiting" text="Waiting for Naledi" elapsed="1m" />
        <Composer placeholder="Message Weekend at Mum’s" to="chef" botAccent="chef" />
      </main>
      {panel && <GroupPanel />}
    </Desktop>
  );
}

function Phone() {
  return (
    <div data-artboard className="comp-phone relative flex flex-col bg-background text-foreground">
      <div className="h-[47px] shrink-0" />
      <div className="relative h-16 shrink-0">
        <GroupHeader name="Weekend at Mum’s" bots={['chef']} narrow />
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden">
        <div className="flex flex-col px-4 pb-3">
          <WeekendTranscript narrow />
        </div>
      </div>
      <StatusLine bot="chef" state="waiting" text="Waiting for Naledi" elapsed="1m" />
      <div className="pb-[22px]">
        <Composer placeholder="Message the group" to="chef" botAccent="chef" />
      </div>
    </div>
  );
}

function PickRow({
  children,
  added,
  hint,
}: {
  children: ReactNode;
  added?: boolean;
  hint?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={added}
      className={cn(
        'flex h-11 w-full items-center gap-3 rounded-[10px] px-2.5 text-left',
        added && 'bg-accent',
      )}
    >
      {children}
      {added ? (
        <Check aria-label="Added" className="size-4 text-foreground" strokeWidth={2} />
      ) : hint ? (
        <span className="text-xs text-muted-foreground">{hint}</span>
      ) : null}
    </button>
  );
}

function CreateGroup() {
  return (
    <Desktop sidebar={<Sidebar chefShared={false} />}>
      <main className="relative flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-5">
          <h1 className="text-base font-medium text-foreground">New group</h1>
          <span className="flex-1" />
          <button
            type="button"
            aria-label="Close new group"
            className="flex size-9 items-center justify-center rounded-full text-muted-foreground"
          >
            <X className="size-4" strokeWidth={1.75} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          <div className="mx-auto flex w-full max-w-[600px] flex-col gap-5 px-6 pt-8">
            <div className="flex min-h-12 flex-wrap items-center gap-2 rounded-[14px] border border-border bg-card px-3 py-2 ring-2 ring-ring/60">
              <span className="text-sm text-muted-foreground">To</span>
              <span className="flex h-7 items-center gap-1.5 rounded-full bg-accent pl-1 pr-1 text-sm">
                <Initials who="NM" size={20} />
                <span className="font-medium">Naledi</span>
                <button
                  type="button"
                  aria-label="Remove Naledi"
                  className="flex size-5 items-center justify-center rounded-full text-muted-foreground"
                >
                  <X className="size-3" strokeWidth={2} />
                </button>
              </span>
              <ToChip bot="chef" />
              <span className="h-5 w-px bg-foreground" />
            </div>

            <div className="rounded-[14px] border border-border bg-card p-1.5">
              <h2 className="px-2.5 pb-1 pt-2 text-xs font-medium text-muted-foreground">People</h2>
              <PickRow added>
                <Initials who="NM" size={28} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-base text-foreground">Naledi</span>
                  <span className="text-xs text-muted-foreground">naledi@example.com</span>
                </span>
              </PickRow>
              <h2 className="px-2.5 pb-1 pt-3 text-xs font-medium text-muted-foreground">
                Your bots
              </h2>
              <PickRow added>
                <Face bot="chef" size={28} />
                <span className="flex-1 text-base text-foreground">Chef</span>
              </PickRow>
              <PickRow hint="Add to group">
                <Face bot="butler" size={28} />
                <span className="flex-1 text-base text-foreground">ButlerBot</span>
              </PickRow>
              <PickRow>
                <Face bot="budget" size={28} />
                <span className="flex-1 text-base text-foreground">BudgetBot</span>
              </PickRow>
              <PickRow>
                <Face bot="pa" size={28} />
                <span className="flex-1 text-base text-foreground">PA</span>
              </PickRow>
              <div className="mx-2.5 my-1.5 h-px bg-border" />
              <button
                type="button"
                className="flex h-10 w-full items-center gap-3 rounded-[10px] px-2.5 text-left text-base text-muted-foreground"
              >
                <span
                  aria-hidden
                  className="flex size-7 items-center justify-center rounded-full border border-dashed border-border"
                >
                  <Plus className="size-4" strokeWidth={1.75} />
                </span>
                New bot for this group
              </button>
            </div>

            <p className="flex gap-2.5 rounded-[10px] bg-accent/60 px-3.5 py-2.5 text-sm text-muted-foreground">
              <Users aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
              <span>
                Naledi will be able to talk to Chef in this group. Chef won’t use anything from your
                private chats.
              </span>
            </p>

            <div className="flex flex-col gap-3">
              <div className="flex h-10 items-center rounded-[10px] border border-border bg-card px-3 text-base text-muted-foreground">
                Name this group (optional)
              </div>
              <div className="flex items-center gap-3 px-1">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-base text-foreground">Keep this group</span>
                  <span className="text-sm text-muted-foreground">
                    Off: tidied after 3 quiet days.
                  </span>
                </div>
                <Toggle on={false} label="Keep this group" />
              </div>
            </div>
          </div>
        </div>
        <Composer
          placeholder="Message the group to start it"
          to="chef"
          botAccent="chef"
          hint="Your first message creates the group."
        />
      </main>
    </Desktop>
  );
}

function Share() {
  return (
    <div data-artboard className="comp-desktop relative flex bg-background text-foreground">
      <Sidebar selectedBot="chef" chefShared={false} />
      <main className="relative flex min-w-0 flex-1 flex-col" style={accent('chef')}>
        <header className="absolute inset-x-0 top-0 z-20 flex h-16 items-center justify-center px-3">
          <div className="flex h-10 items-center gap-1 rounded-full border border-border bg-card pl-1.5 pr-3 shadow-float">
            <Face bot="chef" size={28} />
            <span className="pl-1 text-base font-medium">Chef</span>
            <span className="px-1 text-muted-foreground/60">·</span>
            <span className="text-base text-muted-foreground">Batch cooking ideas</span>
            <ChevronDown
              aria-hidden
              className="ml-1 size-3.5 text-muted-foreground"
              strokeWidth={1.75}
            />
          </div>
        </header>
        <div className="mx-auto flex w-full max-w-[720px] flex-col px-6 pt-16">
          <Day label="Yesterday" />
          <Mine bot="chef">What can I batch cook on Sunday that freezes well?</Mine>
          <BotSays bot="chef">
            <p>
              Three that freeze well and reheat in under ten minutes: a bean chilli, a lentil ragù
              and a Thai green curry base. Want quantities for four?
            </p>
          </BotSays>
        </div>
      </main>
      <aside
        aria-label="Chef"
        className="comp-panel flex h-full flex-col border-l border-border bg-background"
        style={accent('chef')}
      >
        <div className="flex h-14 items-center justify-end gap-1 px-3">
          <button
            type="button"
            className="h-8 rounded-full border border-border px-3 text-sm text-foreground"
          >
            Share
          </button>
          <button
            type="button"
            aria-label="Close bot panel"
            className="flex size-9 items-center justify-center rounded-full text-muted-foreground"
          >
            <X className="size-4" strokeWidth={1.75} />
          </button>
        </div>
        <div className="flex flex-col items-center gap-2 pb-4">
          <Face bot="chef" size={96} />
          <h2 className="text-lg font-semibold">Chef</h2>
        </div>
        <div className="flex gap-5 border-b border-border px-5 text-sm">
          <span className="border-b-2 border-bot pb-2 font-medium text-foreground">Details</span>
          <span className="pb-2 text-muted-foreground">Memory</span>
          <span className="pb-2 text-muted-foreground">Library</span>
          <span className="pb-2 text-muted-foreground">Computer</span>
        </div>
        <div className="flex flex-col px-5 pt-3">
          {[
            ['Job', 'Weekly meal plans and shopping lists'],
            ['Model', 'GPT-6 Luna'],
            ['Sharing', 'Only you'],
          ].map(([k, v]) => (
            <div
              key={k}
              className="flex h-11 items-center justify-between border-b border-border text-sm"
            >
              <span className="text-muted-foreground">{k}</span>
              <span className="max-w-[220px] truncate text-foreground">{v}</span>
            </div>
          ))}
        </div>
      </aside>

      <div aria-hidden className="absolute inset-0 z-40 bg-[var(--scrim)]" />
      <dialog
        open
        aria-label="Share Chef"
        className="m-0 absolute left-1/2 top-1/2 z-50 w-[460px] -translate-x-1/2 -translate-y-1/2 rounded-[18px] border border-border bg-popover p-6 shadow-float"
        style={accent('chef')}
      >
        <div className="flex items-start gap-4">
          <Face bot="chef" size={56} />
          <div className="flex min-w-0 flex-1 flex-col gap-1 pt-1">
            <h2 className="text-xl font-semibold text-foreground">Share Chef</h2>
            <p className="text-sm text-muted-foreground">
              Chef is private to you until you share it.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground"
          >
            <X className="size-4" strokeWidth={1.75} />
          </button>
        </div>
        <div className="mt-5 flex h-14 items-center gap-3 rounded-[12px] border border-border px-3">
          <Initials who="NM" size={32} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-base text-foreground">Naledi</span>
            <span className="text-xs text-muted-foreground">naledi@example.com</span>
          </span>
          <Toggle on label="Share with Naledi" />
        </div>
        <div className="mt-5 grid grid-cols-2 gap-5">
          <div>
            <h3 className="pb-2 text-xs font-medium text-muted-foreground">What Naledi gets</h3>
            <ul className="flex flex-col gap-2 text-sm text-foreground">
              {[
                'Her own chats with Chef',
                'Chef in groups she’s in',
                'Chef’s name, face and job',
              ].map((t) => (
                <li key={t} className="flex gap-2">
                  <Check
                    aria-hidden
                    className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                    strokeWidth={2}
                  />
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="pb-2 text-xs font-medium text-muted-foreground">Stays yours</h3>
            <ul className="flex flex-col gap-2 text-sm text-foreground">
              {['What Chef learnt in your chats', 'Its settings and model', 'Your computers'].map(
                (t) => (
                  <li key={t} className="flex gap-2">
                    <Lock
                      aria-hidden
                      className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                      strokeWidth={2}
                    />
                    {t}
                  </li>
                ),
              )}
            </ul>
          </div>
        </div>
        <p className="mt-5 text-sm text-muted-foreground">
          When Naledi asks Chef for something, it runs on her computers and her models key. Her
          chats with Chef are private to her.
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            className="h-9 rounded-[8px] border border-border px-4 text-sm text-foreground"
          >
            Cancel
          </button>
          <button
            type="button"
            className="h-9 rounded-[8px] bg-foreground px-4 text-sm font-medium text-background"
          >
            Share
          </button>
        </div>
      </dialog>
    </div>
  );
}

function Tidy() {
  return (
    <Desktop sidebar={<Sidebar selectedGroup="gift" />}>
      <main className="relative flex min-w-0 flex-1 flex-col">
        <GroupHeader name="Gift for Dad" bots={['pa']} />
        <div className="absolute inset-x-0 top-16 z-10 flex justify-center px-4">
          <div
            role="status"
            className="flex h-10 max-w-[720px] flex-1 items-center gap-3 rounded-[12px] border border-border bg-card pl-3.5 pr-1.5"
          >
            <Archive
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
            />
            <span className="min-w-0 flex-1 truncate text-sm text-foreground">
              This group has been quiet. It will be tidied in 2 days.
            </span>
            <button
              type="button"
              className="h-7 rounded-[8px] bg-foreground px-3 text-sm font-medium text-background"
            >
              Keep it
            </button>
            <button
              type="button"
              aria-label="Dismiss"
              className="flex size-7 items-center justify-center rounded-[8px] text-muted-foreground"
            >
              <X className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
        <div className="mt-28 flex min-h-0 flex-1 flex-col justify-end overflow-hidden">
          <div className="mx-auto flex w-full max-w-[720px] flex-col px-6 pb-4">
            <Day label="Monday" />
            <SystemLine text="Naledi started this group with Bhekani and PA" />
            <Theirs who="NM" name="Naledi">
              <Mention bot="pa" /> ideas for Dad’s birthday? He likes gardening and jazz, under £60.
            </Theirs>
            <BotSays bot="pa">
              <p>Three ideas under £60:</p>
              <ul>
                <li>
                  <b>A Japanese pruning saw</b> with a leather sheath, £38
                </li>
                <li>
                  <b>Blue Note vinyl box</b>, three classic albums, £52
                </li>
                <li>
                  <b>A herb-growing kit</b> for the kitchen window, £29
                </li>
              </ul>
            </BotSays>
            <Mine bot="pa">The pruning saw. I’ll order it tonight.</Mine>
            <Theirs who="NM" name="Naledi">
              Perfect, thanks
            </Theirs>
          </div>
        </div>
        <Composer placeholder="Message Gift for Dad" botAccent="pa" />
      </main>
    </Desktop>
  );
}

function SidebarSheet() {
  return (
    <div
      data-artboard
      className="comp-sidebar-sheet flex gap-10 bg-background p-10 text-foreground"
    >
      <div className="flex w-[274px] flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          Bots, then groups. Shared bots carry a people mark.
        </p>
        <div className="comp-sidebar-frame overflow-hidden rounded-[14px] border border-border">
          <Sidebar selectedGroup="weekend" />
        </div>
      </div>
      <div className="flex w-[274px] flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          ＋ offers New bot and New group. Tidied groups open in place.
        </p>
        <div className="comp-sidebar-frame overflow-hidden rounded-[14px] border border-border">
          <Sidebar menu tidiedOpen />
        </div>
      </div>
    </div>
  );
}

function App() {
  switch (board) {
    case 'phone':
      return <Phone />;
    case 'create':
      return <CreateGroup />;
    case 'share':
      return <Share />;
    case 'settings':
      return <GroupChat panel />;
    case 'tidy':
      return <Tidy />;
    case 'sidebar':
      return <SidebarSheet />;
    default:
      return <GroupChat />;
  }
}

installExporter();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
