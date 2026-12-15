import '../src/lib/zod-config';
import { StrictMode, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowUp,
  ArrowUpRight,
  Ban,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Copy,
  FilePlus2,
  FileSpreadsheet,
  GitBranch,
  Info,
  ListChecks,
  Mic,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  SquarePen,
  X,
  type LucideIcon,
} from 'lucide-react';

import { BotFace } from '../src/faces/BotFace';
import { COLOR_HEX, type FaceSpec } from '../src/faces/face-spec';
import { Switch } from '../src/components/ui/switch';
import { Group, Row } from '../src/forms';
import { textOn } from '../src/lib/contrast';
import { cn } from '../src/lib/utils';
import '../src/index.css';
import './group-comps.css';

const params = new URLSearchParams(location.search);
const comp = params.get('comp') ?? 'reference';
const phone = params.get('viewport') === 'phone';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.classList.toggle('dark', theme === 'dark');
type View = 'default' | 'nerd';
const viewParam: View = params.get('view') === 'nerd' ? 'nerd' : 'default';

const BUTLER: FaceSpec = { v: 1, body: 'squircle', color: 'red', eyes: 'pill', eyeScale: 1 };
const accent = {
  '--bot': COLOR_HEX.red,
  '--bot-foreground': textOn(COLOR_HEX.red),
} as CSSProperties;
const WORKING = comp === 'sidebar' || comp === 'working';
const BOTS: {
  name: string;
  face: FaceSpec;
  preview: string;
  unread?: boolean;
  working?: boolean;
}[] = [
  {
    name: 'ButlerBot',
    face: BUTLER,
    preview: WORKING
      ? 'Reading the six listings…'
      : 'Hillview Cottage is the best all-round pick: £1,240 for five nights…',
    working: WORKING,
  },
  {
    name: 'Chef',
    face: { v: 1, body: 'blob', color: 'green', eyes: 'pill', eyeScale: 1 },
    preview:
      'Done. Traybake on Thursday, rice on Friday. The shopping list goes out Friday morning.',
  },
  {
    name: 'DevBot',
    face: { v: 1, body: 'pebble', color: 'sky', eyes: 'pill', eyeScale: 1 },
    preview: 'The pull request is open and the checks are green. Want me to merge it?',
    unread: true,
  },
  {
    name: 'BudgetBot',
    face: { v: 1, body: 'cloud', color: 'violet', eyes: 'pill', eyeScale: 1 },
    preview: 'You are £42 under for the month, mostly because the car service moved to December.',
  },
];

const REQUEST =
  'Compare the six listings I have open in my browser for the family trip, side by side in a sheet, so I can decide. There is a one-year-old with us.';
const PLAN =
  'I’ll read each of the six listings in my own browser and put them side by side in one sheet, with prices for your dates.';
const NOTE = 'Four of six read. Comparing them now. I’ll send it when it’s ready.';

function Bubble({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-end gap-1 pt-3">
      <div
        data-accent="bubble"
        className="max-w-[80%] rounded-[18px] bg-bot-bubble px-4 py-2.5 text-body text-bot-bubble-foreground"
      >
        {children}
      </div>
    </div>
  );
}
function Reply({ children, mark }: { children: ReactNode; mark?: string }) {
  return (
    <div className="flex gap-3 pt-3">
      <span className="inline-flex w-5 shrink-0 pt-0.5">
        <BotFace face={BUTLER} state="idle" size={20} label="ButlerBot" />
      </span>
      <div className="min-w-0 flex-1 text-body">
        {children}
        {mark && <Mark label={mark} />}
      </div>
    </div>
  );
}
function Indent({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-3 pt-3">
      <div className="w-5 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
function Day({ label }: { label: string }) {
  return (
    <div role="separator" className="flex justify-center pt-5 pb-1">
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

function Mark({ label }: { label: string }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className="-ml-1 mt-1 flex h-7 w-fit items-center gap-1.5 rounded-full px-1.5 text-xs text-muted-foreground transition-colors duration-[120ms] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
    >
      <BookOpen aria-hidden className="size-3 shrink-0" strokeWidth={1.75} />
      {label}
    </button>
  );
}

function GrantLine({ children, undone }: { children: ReactNode; undone?: boolean }) {
  return (
    <Indent>
      <p className="flex min-h-7 items-center gap-2 text-sm text-muted-foreground">
        <ShieldCheck aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
        <span className="min-w-0">{children}</span>
        {!undone && (
          <button
            type="button"
            className="h-7 shrink-0 rounded-md px-1.5 font-medium text-foreground underline underline-offset-3 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
          >
            Undo
          </button>
        )}
      </p>
    </Indent>
  );
}

type Entry = { icon: LucideIcon; text: string; detail?: boolean; live?: boolean; time?: string };

const ENTRIES: Entry[] = [
  { icon: Check, text: 'Opened the six listings in my browser', detail: true },
  {
    icon: Check,
    text: 'Read each page for price, beds, cot, pool fencing and cancellation',
    detail: true,
  },
  { icon: Check, text: 'Converted the prices at the day’s rate', detail: true },
  { icon: Check, text: 'Made the sheet “Family trip: six stays”', detail: true },
  { icon: BookOpen, text: 'This reply read web pages 6' },
  { icon: Check, text: 'Cost £0.31 · 212k tokens' },
  { icon: Check, text: 'Moved to GPT-5.5 after Sonnet 5.5 reached its usage limit' },
];
const WORKING_ENTRIES: Entry[] = [
  { icon: Check, text: 'Opened the six listings in my browser', detail: true },
  {
    icon: Check,
    text: 'Read 4 of 6 pages for price, beds, cot, pool fencing and cancellation',
    detail: true,
  },
  { icon: CircleDashed, text: 'Reading listing 5 of 6', live: true },
];
const MONDAY_ENTRIES: Entry[] = [
  { icon: ShieldCheck, text: 'You allowed: read the insurer’s renewal page', time: '10:34' },
  { icon: ShieldCheck, text: 'You allowed: read the policy PDF in your Drive', time: '10:41' },
  { icon: ShieldCheck, text: 'You allowed: read three comparison pages', time: '10:58' },
  { icon: Check, text: 'Compared the renewal with two other quotes', detail: true, time: '11:20' },
  { icon: ShieldCheck, text: 'You allowed: read the quote from your email', time: '11:51' },
  { icon: Ban, text: 'Timed out, not run: send the renewal form', time: '11:54' },
  { icon: Check, text: 'Cost £0.12 · 84k tokens' },
];

function StepList({ rows }: { rows: Entry[] }) {
  return (
    <ol className="mt-1 ml-[7px] border-l border-border pl-4">
      {rows.map((row) => (
        <li key={row.text} className="flex min-h-7 items-start gap-2 py-1 text-sm">
          <span aria-hidden className="flex size-4 shrink-0 items-center justify-center pt-0.5">
            <row.icon
              className={cn('size-3.5', row.live ? 'text-foreground' : 'text-muted-foreground')}
              strokeWidth={row.icon === Check ? 2 : 1.75}
            />
          </span>
          <span
            className={cn('min-w-0 flex-1', row.live ? 'text-foreground' : 'text-foreground/90')}
          >
            {row.text}
          </span>
          {row.time && (
            <span className="tabular shrink-0 text-xs text-muted-foreground">{row.time}</span>
          )}
          {row.detail && !phone && (
            <button
              type="button"
              className="shrink-0 rounded px-1 text-xs text-muted-foreground hover:text-foreground"
            >
              Technical details
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}

function WorkLine({
  state,
  open,
  rows: given,
  summary: line,
}: {
  state: 'working' | 'settled';
  open: boolean;
  rows?: Entry[];
  summary?: string;
}) {
  const summary =
    line ??
    (state === 'working'
      ? 'Working · read 4 pages'
      : 'Worked for 16 min · read 6 pages · made 1 sheet');
  return (
    <Indent>
      <button
        type="button"
        aria-expanded={open}
        className="flex h-7 max-w-full items-center gap-1.5 rounded-md text-sm text-muted-foreground transition-colors duration-[120ms] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 transition-transform duration-[120ms]',
            open && 'rotate-90',
          )}
          strokeWidth={1.75}
        />
        <span className="tabular truncate">{summary}</span>
      </button>
      {open && <StepList rows={given ?? (state === 'working' ? WORKING_ENTRIES : ENTRIES)} />}
    </Indent>
  );
}

function PendingCard() {
  return (
    <div className="flex gap-3 pt-3">
      <span className="inline-flex w-5 shrink-0 pt-1">
        <BotFace face={BUTLER} state="waiting" size={20} label="ButlerBot" />
      </span>
      <div className="min-w-0 flex-1 rounded-[14px] border border-border bg-card p-4 shadow-card">
        <h3 className="text-lg font-[550]">Email the sheet to Naledi?</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          ButlerBot wants to send naledi@family.example a link to “Family trip: six stays”. The
          sheet holds your travel dates.
        </p>
        <button
          type="button"
          className="mt-2 flex h-7 items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronRight aria-hidden className="size-3.5" strokeWidth={1.75} />
          Show exact action
        </button>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="h-9 rounded-[8px] border border-input px-3 text-sm font-medium"
          >
            Don’t send
          </button>
          <button
            type="button"
            className="h-9 rounded-[8px] bg-primary px-3 text-sm font-medium text-primary-foreground"
          >
            Send once
          </button>
        </div>
      </div>
    </div>
  );
}

function BlockedRecord() {
  return (
    <Indent>
      <p className="flex min-h-7 items-center gap-2 text-sm text-muted-foreground">
        <Ban aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
        <span className="min-w-0">Blocked by your rule: send to naledi@family.example</span>
      </p>
    </Indent>
  );
}

function FailureRow() {
  return (
    <Reply>
      <p>
        <span className="text-destructive">
          I couldn’t read Orchard Barn: its page needs a sign-in.
        </span>{' '}
        Sign in to it in my browser, then retry.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="flex h-8 items-center gap-1.5 rounded-[8px] border border-input px-3 text-sm font-medium"
        >
          <RotateCcw aria-hidden className="size-3.5" strokeWidth={1.75} />
          Retry
        </button>
      </div>
    </Reply>
  );
}

function MadeCard() {
  return (
    <Indent>
      <div className="flex w-fit max-w-full items-center gap-3 rounded-[14px] border border-border bg-card py-2.5 pr-3 pl-3 shadow-card">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-accent text-muted-foreground">
          <FileSpreadsheet className="size-[18px]" strokeWidth={1.75} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-base font-medium">Family trip: six stays</span>
          <span className="truncate text-sm text-muted-foreground">
            Google Sheet · 2 tabs · made just now
          </span>
        </span>
        <ArrowUpRight
          aria-hidden
          className="ml-1 size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
      </div>
    </Indent>
  );
}

function Result() {
  return (
    <>
      <MadeCard />
      <Reply mark="From the web">
        <p>
          <strong className="font-semibold">Hillview Cottage is the best all-round pick.</strong>{' '}
          £1,240 for five nights (about €1,430), a fenced pool, a cot supplied, and free
          cancellation until 14 December.
        </p>
        <ul className="mt-2 list-disc pl-5 text-body marker:text-muted-foreground">
          <li>The only one with a fenced pool and a kitchen, which matters with a one-year-old.</li>
          <li>The rate is £310 under the dearest stay, and the second-best review score.</li>
          <li>Closest to the beach: a 6 minute walk.</li>
        </ul>
        <p className="mt-2">
          Orchard Barn is the cheapest at £980, but has no cot and an open pool. Skip Station Court:
          the listed price leaves out a £180 cleaning fee.
        </p>
        <p className="mt-2">Ask Hillview whether the pool gate locks before you book.</p>
      </Reply>
    </>
  );
}

function ReferenceTask({ view }: { view: View }) {
  return (
    <>
      <Bubble>{REQUEST}</Bubble>
      <Reply>
        <p>{PLAN}</p>
      </Reply>
      <Reply>
        <p>{NOTE}</p>
      </Reply>
      {view === 'nerd' && <WorkLine state="settled" open={false} />}
      <Result />
    </>
  );
}

const ICON_BUTTON =
  'flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground';

function Header({ menu }: { menu: boolean }) {
  return (
    <header
      className={cn(
        'absolute inset-x-0 top-0 z-20 flex h-16 items-center justify-center px-3',
        phone && 'border-b border-border bg-background',
      )}
    >
      {phone && (
        <span className={cn(ICON_BUTTON, 'absolute left-2')}>
          <ChevronLeft className="size-5" strokeWidth={1.75} />
        </span>
      )}
      <div className="flex h-10 items-center rounded-full border border-border bg-card/95 pl-1.5 pr-3 shadow-float">
        <span className="flex shrink-0 items-center gap-2">
          <span className="inline-flex shrink-0">
            <BotFace face={BUTLER} state="idle" size={28} label="ButlerBot, idle" />
          </span>
          <span className="text-base font-medium">ButlerBot</span>
        </span>
      </div>
      <span className={cn(ICON_BUTTON, 'absolute right-12', menu && 'bg-accent text-foreground')}>
        <MoreHorizontal className="size-4" strokeWidth={1.75} />
      </span>
      <span className={cn(ICON_BUTTON, 'absolute right-3')}>
        <Info className="size-4" strokeWidth={1.75} />
      </span>
      {menu && <ConversationMenu />}
    </header>
  );
}

function ConversationMenu() {
  const item = 'flex h-9 items-center rounded-[6px] px-2.5 text-base';
  return (
    <div
      role="menu"
      className={cn(
        'absolute top-[58px] z-30 w-64 rounded-[10px] border border-border bg-popover p-1.5 text-popover-foreground shadow-float',
        phone ? 'right-3' : 'right-12',
      )}
    >
      <span className={item}>Share…</span>
      <span className={item}>Keep open</span>
      <span className={item}>Exclude from dreaming</span>
      <span className={item}>Settle</span>
    </div>
  );
}

function Sidebar({ full }: { full?: boolean }) {
  return (
    <aside
      aria-label="Bots"
      className={cn(
        'flex h-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground',
        full ? 'w-full' : 'comp-sidebar',
      )}
    >
      <div className="flex h-14 shrink-0 items-center gap-1 px-3">
        <span className="flex h-9 min-w-0 flex-1 items-center gap-2 pl-2.5 text-base text-muted-foreground">
          <Search aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
          <span className="flex-1">Search</span>
          {!full && (
            <span aria-hidden className="text-xs">
              ⌘K
            </span>
          )}
        </span>
        <span className="flex size-9 items-center justify-center text-muted-foreground">
          <SquarePen className="size-4" strokeWidth={1.75} />
        </span>
      </div>
      <ul className="px-3 pt-1">
        {BOTS.map((bot) => {
          const selected = bot.name === 'ButlerBot' && !full;
          return (
            <li key={bot.name} className="relative">
              {selected && (
                <span
                  aria-hidden
                  className="absolute -left-3 top-3 h-[28px] w-[3px] rounded-r-full"
                  style={{ background: COLOR_HEX.red }}
                />
              )}
              <div
                className={cn(
                  'flex h-[52px] items-center gap-3 rounded-[10px] px-2.5',
                  selected && 'bg-sidebar-accent',
                )}
              >
                <BotFace
                  face={bot.face}
                  state={bot.working ? 'working' : 'idle'}
                  size={32}
                  label={bot.name}
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-base font-medium">{bot.name}</span>
                  <span className="truncate text-sm text-muted-foreground">{bot.preview}</span>
                </span>
                {bot.unread && (
                  <span
                    role="img"
                    aria-label="Unread"
                    className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
                  />
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

function StatusLine({ label, elapsed }: { label: string; elapsed: string }) {
  return (
    <div className="mx-auto flex h-9 w-full max-w-[720px] items-center gap-2.5 px-4">
      <BotFace face={BUTLER} state="working" size={20} label="" />
      <span role="status" className="min-w-0 truncate text-sm text-muted-foreground">
        {label}
      </span>
      <span aria-hidden className="tabular shrink-0 text-xs text-muted-foreground">
        {elapsed}
      </span>
    </div>
  );
}

type ComposerVariant = 'default' | 'menu' | 'changed';

function Composer({ variant, working }: { variant: ComposerVariant; working?: boolean }) {
  return (
    <div className="absolute inset-x-0 bottom-0 z-10 pb-4" style={accent}>
      {working && <StatusLine label="Reading the six listings…" elapsed="9m 40s" />}
      <div className="relative mx-auto w-full max-w-[760px] px-4 sm:px-6">
        {variant === 'menu' && <PlusMenu />}
        <div className="rounded-[20px] border border-input bg-card shadow-card">
          <p className="min-h-[52px] px-4 pt-3.5 pb-1 text-body text-muted-foreground">
            Message ButlerBot
          </p>
          <div className="flex h-12 items-center gap-1 px-2 pb-1">
            <div className="flex min-w-0 flex-1 items-center gap-0.5 pr-12 sm:gap-1">
              <span
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground',
                  variant === 'menu' && 'bg-accent',
                )}
              >
                <Plus className="size-[18px]" strokeWidth={1.75} />
              </span>
              {variant === 'changed' && (
                <span className="flex h-8 max-w-48 items-center gap-1 rounded-full bg-accent px-3 text-sm text-foreground">
                  <span className="truncate">Opus 5.5</span>
                  <span className="sr-only"> — model for this chat</span>
                  <ChevronDown aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
                </span>
              )}
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground">
                <Mic className="size-[18px]" strokeWidth={1.75} />
              </span>
            </div>
            <span className="flex size-9 items-center justify-center rounded-full bg-accent text-muted-foreground">
              <ArrowUp className="size-[18px]" strokeWidth={2} />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function PlusMenu() {
  const item = 'flex items-start gap-2.5 rounded-[6px] px-2.5 py-1.5 text-base';
  return (
    <div
      role="menu"
      className="absolute bottom-[calc(100%+8px)] left-4 z-30 w-80 rounded-[10px] border border-border bg-popover p-1.5 text-popover-foreground shadow-float sm:left-6"
    >
      <span className={item}>
        <span className="flex flex-col">
          <span>Attach photos or text files</span>
          <span className="text-xs text-muted-foreground">
            PNG/JPEG: 4 MiB. UTF-8 text: 256 KiB. Four files at most. Sending shares them with this
            chat’s model provider.
          </span>
        </span>
      </span>
      <span className={item}>Files &amp; retention…</span>
      <span className={item}>
        <span className="flex flex-col">
          <span>Model for this chat…</span>
          <span className="text-xs text-muted-foreground">Sonnet 5.5, the bot’s default</span>
        </span>
      </span>
      <div className="my-1 h-px bg-border" />
      <span className={item}>Run on a computer…</span>
      <span className={item}>Schedule a task…</span>
    </div>
  );
}

const MENU_ITEMS: { icon: LucideIcon; label: string }[] = [
  { icon: ListChecks, label: 'How was this done?' },
  { icon: GitBranch, label: 'Fork from here' },
  { icon: FilePlus2, label: 'Save to Library' },
  { icon: Copy, label: 'Copy link to message' },
  { icon: RotateCcw, label: 'Regenerate with another model…' },
];

function ReplyActions({ open }: { open: boolean }) {
  const button =
    'flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground';
  return (
    <div className="relative mt-0.5 -ml-1.5 flex items-center gap-0.5">
      <span className={button}>
        <Copy className="size-3.5" strokeWidth={1.75} />
      </span>
      <span className={cn(button, open && 'bg-accent text-foreground')}>
        <MoreHorizontal className="size-4" strokeWidth={1.75} />
      </span>
      {open && !phone && (
        <div
          role="menu"
          className="absolute top-8 left-0 z-30 w-72 rounded-[10px] border border-border bg-popover p-1.5 text-popover-foreground shadow-float"
        >
          {MENU_ITEMS.map((item) => (
            <span
              key={item.label}
              className={cn(
                'flex h-9 items-center gap-2.5 rounded-[6px] px-2.5 text-base',
                item.label === 'How was this done?' && 'bg-accent',
              )}
            >
              <item.icon aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
              {item.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function ActionSheet() {
  return (
    <>
      <div aria-hidden className="fixed inset-0 z-30 bg-[rgb(20_14_8/.32)]" />
      <dialog
        open
        aria-label="Message actions"
        className="m-0 fixed inset-x-0 top-auto bottom-0 w-full z-40 rounded-t-[18px] border-t border-border bg-background px-2 pt-2 pb-6"
      >
        <div aria-hidden className="mx-auto mb-2 h-1 w-9 rounded-full bg-border" />
        {MENU_ITEMS.map((item) => (
          <span
            key={item.label}
            className={cn(
              'flex h-12 items-center gap-3 rounded-[10px] px-3 text-base',
              item.label === 'How was this done?' && 'bg-accent',
            )}
          >
            <item.icon aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
            {item.label}
          </span>
        ))}
      </dialog>
    </>
  );
}

const SOURCES = [
  { host: 'hillviewcottage.example', title: 'Hillview Cottage: rates and availability' },
  { host: 'orchardbarn.example', title: 'Orchard Barn: the barn, the grounds, the pool' },
  { host: 'stationcourt.example', title: 'Station Court: apartments by the harbour' },
  { host: 'lanteglos-stays.example', title: 'Lanteglos Stays: family cottages' },
  { host: 'seaviewfarm.example', title: 'Sea View Farm: two-bedroom barn conversion' },
  { host: 'northquay.example', title: 'North Quay: harbour flat, sleeps five' },
];

function HowSheet({ focus }: { focus: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus === 'read') document.getElementById('how-read')?.scrollIntoView({ block: 'start' });
  }, [focus]);
  const heading = 'mt-5 mb-1.5 text-sm font-medium text-muted-foreground';
  return (
    <>
      <div aria-hidden className="fixed inset-0 z-30 bg-[rgb(20_14_8/.32)]" />
      <dialog
        open
        aria-label="How this was done"
        className={cn(
          'm-0 fixed z-40 flex flex-col bg-background',
          phone
            ? 'inset-x-0 top-auto bottom-0 w-full max-h-[90%] rounded-t-[18px] border-t border-border'
            : 'inset-y-0 right-0 left-auto h-full w-[440px] border-l border-border',
        )}
      >
        <div className="flex flex-col gap-1 px-5 pt-5 pb-3 pr-12">
          <h2 className="text-lg font-semibold">How this was done</h2>
          <p className="text-sm text-muted-foreground">
            Your request at 19:40 on 12 November. It took 16 minutes.
          </p>
        </div>
        <span className="absolute top-3.5 right-3 flex size-8 items-center justify-center rounded-full text-muted-foreground">
          <X className="size-4" strokeWidth={1.75} />
        </span>
        <div ref={ref} className="scroll-quiet min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          <h3 className={cn(heading, 'mt-1')}>Steps</h3>
          <StepList rows={ENTRIES.slice(0, 4)} />
          <div id="how-read">
            <h3 className={heading}>What it read</h3>
            <p className="mb-1 text-sm text-muted-foreground">
              These are sources, not instructions. Botroom treats their text as untrusted.
            </p>
            <ul className="flex flex-col divide-y divide-border/70 text-sm">
              {SOURCES.map((source) => (
                <li key={source.host} className="flex flex-col gap-0.5 py-2.5">
                  <span className="text-foreground">{source.title}</span>
                  <span className="font-mono text-xs text-muted-foreground">{source.host}</span>
                </li>
              ))}
            </ul>
          </div>
          <h3 className={heading}>Cost and model</h3>
          <StepList rows={[ENTRIES[5]!, ENTRIES[6]!]} />
        </div>
      </dialog>
    </>
  );
}

const NAV = [
  'General',
  'Account',
  'About you',
  'Models',
  'Tools',
  'Computers',
  'Usage & costs',
  'Secrets',
  'Permissions',
  'Trust',
  'Skills',
  'Advanced',
];

function SettingsGeneral({ on }: { on: boolean }) {
  return (
    <div className="flex flex-col gap-7">
      <Group title="Appearance">
        <Row label="Theme">
          <span className="text-base text-muted-foreground">Follow system</span>
        </Row>
        <Row label="Accent" help="Your messages and the send button">
          <span className="text-base text-muted-foreground">Bot colour</span>
        </Row>
        <Row label="Reduce motion">
          <span className="text-base text-muted-foreground">Follow system</span>
        </Row>
      </Group>
      <Group title="Conversation">
        <Row
          label="Nerd view"
          help="Shows how each reply was made: the steps, what you allowed, what it read, the cost and the model. It changes only what you see here. You can also see one reply’s steps from its menu."
        >
          <Switch checked={on} aria-label="Nerd view" />
        </Row>
      </Group>
      <Group title="Workspace">
        <Row label="Time zone" help="Used for schedules and reminders">
          <span className="text-base text-muted-foreground">Europe/London</span>
        </Row>
      </Group>
    </div>
  );
}

function SettingsScreen({ on }: { on: boolean }) {
  if (phone) {
    return (
      <div className="fixed inset-0 z-40 flex flex-col bg-popover">
        <div className="flex h-14 shrink-0 items-center gap-1 border-b border-border px-2">
          <span className={ICON_BUTTON}>
            <ChevronLeft className="size-5" strokeWidth={1.75} />
          </span>
          <h2 className="text-lg font-semibold">General</h2>
        </div>
        <div className="scroll-quiet flex-1 overflow-y-auto p-4">
          <SettingsGeneral on={on} />
        </div>
      </div>
    );
  }
  return (
    <>
      <div aria-hidden className="fixed inset-0 z-30 bg-[rgb(20_14_8/.65)]" />
      <dialog
        open
        aria-label="Settings"
        className="m-0 fixed top-1/2 left-1/2 z-40 flex h-[720px] w-[960px] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[18px] border border-border bg-popover text-popover-foreground shadow-float"
      >
        <nav
          aria-label="Settings sections"
          className="flex w-56 shrink-0 flex-col gap-0.5 border-r border-border p-3"
        >
          <p className="flex h-9 items-center gap-2 px-2.5 text-base font-medium">
            <SettingsIcon aria-hidden className="size-4" strokeWidth={1.75} />
            Settings
          </p>
          {NAV.map((name) => (
            <span
              key={name}
              className={cn(
                'flex h-9 items-center rounded-[8px] px-2.5 text-base',
                name === 'General' ? 'bg-accent font-medium' : 'text-muted-foreground',
              )}
            >
              {name}
            </span>
          ))}
        </nav>
        <div className="scroll-quiet relative flex-1 overflow-y-auto px-8 pb-8">
          <h2 className="sticky top-0 z-10 -mx-8 mb-3 flex h-14 items-center bg-popover px-8 pr-14 text-xl font-semibold">
            General
          </h2>
          <SettingsGeneral on={on} />
        </div>
        <span className="absolute top-3.5 right-3.5 flex size-8 items-center justify-center rounded-full text-muted-foreground">
          <X className="size-4" strokeWidth={1.75} />
        </span>
      </dialog>
    </>
  );
}

function Palette() {
  const row = 'flex h-10 items-center gap-3 rounded-[8px] px-3 text-base';
  return (
    <>
      <div aria-hidden className="fixed inset-0 z-30 bg-[rgb(20_14_8/.32)]" />
      <dialog
        open
        aria-label="Command palette"
        className={cn(
          'm-0 fixed z-40 overflow-hidden rounded-[14px] border border-border bg-popover text-popover-foreground shadow-float',
          phone ? 'inset-x-3 top-16 w-auto' : 'top-[120px] left-1/2 w-[560px] -translate-x-1/2',
        )}
      >
        <div className="flex h-12 items-center gap-2.5 border-b border-border px-4">
          <Search aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
          <span className="text-base">nerd</span>
        </div>
        <div className="p-1.5">
          <p className="px-3 pt-1.5 pb-1 text-xs text-muted-foreground">Commands</p>
          <span className={cn(row, 'bg-accent')}>
            <ListChecks aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
            <span className="flex-1">Turn on Nerd view</span>
            <span className="text-xs text-muted-foreground">Off now</span>
          </span>
          <p className="px-3 pt-2.5 pb-1 text-xs text-muted-foreground">Settings</p>
          <span className={row}>
            <SettingsIcon aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
            <span className="flex-1">General · Nerd view</span>
          </span>
        </div>
      </dialog>
    </>
  );
}

function Conversation({
  children,
  menu = false,
  composer = 'default',
  working = false,
  overlay,
}: {
  children: ReactNode;
  menu?: boolean;
  composer?: ComposerVariant;
  working?: boolean;
  overlay?: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (params.get('scroll') === 'end' && scroller.current)
      scroller.current.scrollTop = scroller.current.scrollHeight;
  }, []);
  return (
    <div className="relative h-full min-w-0 flex-1 overflow-hidden" style={accent}>
      <div
        ref={scroller}
        className={cn(
          'scroll-quiet absolute inset-0 overflow-y-auto',
          phone ? 'pt-24' : 'pt-16',
          working ? 'pb-40' : 'pb-32',
        )}
      >
        <div className="mx-auto flex w-full max-w-[720px] flex-col px-4 sm:px-6">{children}</div>
      </div>
      <Header menu={menu} />
      <Composer variant={composer} working={working} />
      {overlay}
    </div>
  );
}

function Frame({ children, sidebar = true }: { children: ReactNode; sidebar?: boolean }) {
  if (phone)
    return (
      <div data-artboard className="comp-phone relative flex bg-background text-foreground">
        {children}
      </div>
    );
  return (
    <div data-artboard className="comp-desktop flex bg-background text-foreground">
      {sidebar && <Sidebar />}
      <main className="relative min-w-0 flex-1">{children}</main>
    </div>
  );
}

function Pane({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="relative h-full w-1/2 min-w-0 border-r border-border last:border-r-0">
      <span className="absolute top-[22px] left-4 z-30 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-muted-foreground">
        {label}
      </span>
      {children}
    </div>
  );
}

const FRIEND_FIRST = 'Thursday is the long day. Can you move the pool gate question to Friday?';

const OVERLAY_SCREENS = ['reply-menu', 'how-sheet', 'settings', 'palette'] as const;
type OverlayScreen = (typeof OVERLAY_SCREENS)[number];

function ConversationWithOverlay({ screen }: { screen: OverlayScreen }) {
  if (screen === 'reply-menu') {
    return (
      <Frame>
        <Conversation overlay={phone ? <ActionSheet /> : undefined}>
          <Bubble>{FRIEND_FIRST}</Bubble>
          <Reply mark="From the web">
            <p>
              Done. I’ve moved it to Friday’s list, so you’ll see it with the other three booking
              questions.
            </p>
            <ReplyActions open />
          </Reply>
        </Conversation>
      </Frame>
    );
  }
  const overlays = {
    'how-sheet': <HowSheet focus={params.get('focus') ?? 'top'} />,
    settings: <SettingsScreen on={params.get('on') === '1'} />,
    palette: <Palette />,
  };
  return (
    <Frame>
      <Conversation overlay={overlays[screen]}>
        <ReferenceTask view="default" />
      </Conversation>
    </Frame>
  );
}

function TwoDays() {
  const nerd = viewParam === 'nerd';
  return (
    <Frame>
      <Conversation>
        <div className="flex justify-center pt-2">
          <button
            type="button"
            className="h-8 rounded-full px-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            Load earlier messages
          </button>
        </div>
        <Day label="Mon 9 Nov" />
        <Bubble>Sort out the car insurance renewal. It’s due on the 20th.</Bubble>
        <Reply>
          <p>
            I’ll read the renewal, compare it with two other quotes, and tell you which to take.
          </p>
        </Reply>
        {nerd && (
          <WorkLine
            state="settled"
            open
            rows={MONDAY_ENTRIES}
            summary="Worked for 1 h 20 min · 4 allowed · 1 not sent"
          />
        )}
        <Reply mark="From the web">
          <p>
            Renew with your insurer: £612 a year, £48 under the next quote. I didn’t send the form.
            It needs your signature.
          </p>
        </Reply>
        <Day label="Today" />
        <ReferenceTask view={viewParam} />
      </Conversation>
    </Frame>
  );
}

function SidebarComp() {
  if (phone)
    return (
      <Frame>
        <Sidebar full />
      </Frame>
    );
  return (
    <Frame>
      <Conversation working>
        <Bubble>{REQUEST}</Bubble>
        <Reply>
          <p>{PLAN}</p>
        </Reply>
      </Conversation>
    </Frame>
  );
}

function App() {
  const part = params.get('part') ?? 'card';
  const variant =
    (['default', 'menu', 'changed'] as const).find((v) => v === params.get('variant')) ?? 'default';

  if (comp === 'side-by-side') {
    return (
      <div data-artboard className="comp-desktop flex bg-background text-foreground">
        <Pane label="Default view">
          <Conversation>
            <ReferenceTask view="default" />
          </Conversation>
        </Pane>
        <Pane label="Nerd view">
          <Conversation>
            <ReferenceTask view="nerd" />
          </Conversation>
        </Pane>
      </div>
    );
  }
  if (comp === 'working') {
    const nerd = viewParam === 'nerd';
    return (
      <Frame>
        <Conversation working>
          <Bubble>{REQUEST}</Bubble>
          <Reply>
            <p>{PLAN}</p>
          </Reply>
          {nerd && <WorkLine state="working" open />}
        </Conversation>
      </Frame>
    );
  }
  if (comp === 'outside') {
    return (
      <Frame>
        <Conversation>
          <Bubble>{REQUEST}</Bubble>
          <Reply>
            <p>{PLAN}</p>
          </Reply>
          {part === 'card' ? (
            <PendingCard />
          ) : (
            <>
              <BlockedRecord />
              <FailureRow />
              <MadeCard />
            </>
          )}
        </Conversation>
      </Frame>
    );
  }
  if (comp === 'grant-line') {
    return (
      <Frame>
        <Conversation>
          <Bubble>
            Yes, keep reading the listing sites for me this week, and watch the Sheets too.
          </Bubble>
          <Reply>
            <p>Done. I’ll check the six listings each morning and update the sheet.</p>
          </Reply>
          <GrantLine>You gave ButlerBot access to read booking.example for 90 days</GrantLine>
          <GrantLine>You gave ButlerBot access to read your Google Sheets for 30 days</GrantLine>
          <Bubble>Actually, I don’t want it reading my Sheets.</Bubble>
          <GrantLine undone>
            ButlerBot can no longer read your Google Sheets. You undid it at 19:52.
          </GrantLine>
          <Reply>
            <p>Understood. I’ll ask first next time I need a sheet.</p>
          </Reply>
        </Conversation>
      </Frame>
    );
  }
  if (comp === 'mark') {
    return (
      <Frame>
        <Conversation>
          <Bubble>Anything from the school about Friday?</Bubble>
          <Reply mark="From your mail">
            <p>
              Yes: the school wrote at 08:10. Friday is an inset day, so there is no class, and
              pick-up is not needed.
            </p>
          </Reply>
          <Bubble>And what’s the weather like for the beach on Saturday?</Bubble>
          <Reply mark="From the web">
            <p>Dry and 17°C, with a light breeze in the afternoon. The rain comes in on Sunday.</p>
          </Reply>
          <Bubble>Thanks. What’s three times twelve?</Bubble>
          <Reply>
            <p>Thirty-six.</p>
          </Reply>
        </Conversation>
      </Frame>
    );
  }
  const overlay = OVERLAY_SCREENS.find((screen) => screen === comp);
  if (overlay) return <ConversationWithOverlay screen={overlay} />;
  if (comp === 'two-days') return <TwoDays />;
  if (comp === 'sidebar') return <SidebarComp />;
  if (comp === 'pill') {
    return (
      <Frame>
        <Conversation menu={params.get('menu') === '1'}>
          <Bubble>{FRIEND_FIRST}</Bubble>
          <Reply>
            <p>
              Done. I’ve moved it to Friday’s list, so you’ll see it with the other three booking
              questions.
            </p>
          </Reply>
        </Conversation>
      </Frame>
    );
  }
  if (comp === 'composer') {
    return (
      <Frame>
        <Conversation composer={variant}>
          <Bubble>What are we cooking Thursday?</Bubble>
          <Reply>
            <p>
              Thursday is a 20-minute dinner, so I’d do the lemon chicken traybake. Everything goes
              in one tin.
            </p>
          </Reply>
        </Conversation>
      </Frame>
    );
  }
  return (
    <Frame>
      <Conversation>
        <ReferenceTask view={viewParam} />
      </Conversation>
    </Frame>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
