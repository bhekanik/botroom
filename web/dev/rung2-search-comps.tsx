import '../src/lib/zod-config';
import { Fragment, StrictMode, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft,
  Bell,
  ChevronDown,
  CornerDownLeft,
  Layers,
  Plus,
  Search,
  SquarePen,
  X,
} from 'lucide-react';

import { BotFace } from '../src/faces/BotFace';
import { COLOR_HEX, type FaceSpec } from '../src/faces/face-spec';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '../src/components/ui/command';
import { cn } from '../src/lib/utils';
import '../src/index.css';

const params = new URLSearchParams(location.search);
const board = params.get('board') ?? 'palette';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
const phone = params.get('size') === 'phone';
document.documentElement.classList.toggle('dark', theme === 'dark');

type BotId = 'chef' | 'butler' | 'dev' | 'budget' | 'pa';
const BOTS: Record<BotId, { name: string; face: FaceSpec }> = {
  chef: { name: 'Chef', face: { v: 1, body: 'blob', color: 'green', eyes: 'pill', eyeScale: 1 } },
  butler: {
    name: 'ButlerBot',
    face: { v: 1, body: 'squircle', color: 'red', eyes: 'pill', eyeScale: 1 },
  },
  dev: { name: 'DevBot', face: { v: 1, body: 'pebble', color: 'sky', eyes: 'pill', eyeScale: 1 } },
  budget: {
    name: 'BudgetBot',
    face: { v: 1, body: 'cloud', color: 'violet', eyes: 'pill', eyeScale: 1 },
  },
  pa: { name: 'PA', face: { v: 1, body: 'clover', color: 'tangerine', eyes: 'pill', eyeScale: 1 } },
};
const ROSTER: BotId[] = ['chef', 'butler', 'dev', 'budget', 'pa'];

type Kind = 'message' | 'decision' | 'result' | 'work_item' | 'artifact' | 'knowledge';
type Result = {
  id: string;
  kind: Kind;
  bot: BotId;
  date: string;
  parts: [string, string, string];
  compacted?: boolean;
};
const KIND: Record<Kind, string> = {
  message: 'Message',
  decision: 'Decision',
  result: 'Result',
  work_item: 'Work',
  artifact: 'Artifact',
  knowledge: 'Memory',
};

const RESULTS: Result[] = [
  {
    id: 'r1',
    kind: 'decision',
    bot: 'butler',
    date: '14 Oct',
    parts: [
      'Send the ',
      'Westbridge',
      ' registration form by post, not the portal: the portal rejects scanned PDFs and the post gives a dated receipt.',
    ],
  },
  {
    id: 'r2',
    kind: 'message',
    bot: 'butler',
    date: '14 Oct',
    parts: [
      'The form for the ',
      'Westbridge',
      ' council tax registration is in Drive, in the Flat folder. Submit it before the first.',
    ],
  },
  {
    id: 'r3',
    kind: 'result',
    bot: 'butler',
    date: '3 Nov',
    parts: [
      'Posted the ',
      'Westbridge',
      ' registration form, signed. Royal Mail tracking 7731 4408 2210, due 5 November.',
    ],
  },
  {
    id: 'r4',
    kind: 'message',
    bot: 'budget',
    date: '29 Sep',
    compacted: true,
    parts: [
      'Council tax for the ',
      'Westbridge',
      ' flat is £142 a month from April, paid on the 28th by direct debit.',
    ],
  },
  {
    id: 'r5',
    kind: 'artifact',
    bot: 'pa',
    date: '3 Nov',
    parts: [
      '',
      'Westbridge',
      ' Borough Council registration form, completed and signed, two pages.',
    ],
  },
  {
    id: 'r6',
    kind: 'knowledge',
    bot: 'butler',
    date: '16 Oct',
    parts: [
      '',
      'Westbridge',
      ' Borough Council revenues team answers on 01234 567 890, weekdays 9 to 5; they reply to email within three days.',
    ],
  },
];

const accent = (bot: BotId) => ({ '--bot': COLOR_HEX[BOTS[bot].face.color] }) as CSSProperties;

function Face({ bot, size }: { bot: BotId; size: number }) {
  return (
    <span data-bot={bot} className="inline-flex shrink-0">
      <BotFace face={BOTS[bot].face} state="idle" size={size} label={BOTS[bot].name} />
    </span>
  );
}

function Sentence({ parts }: { parts: [string, string, string] }) {
  return (
    <span className="text-muted-foreground">
      {parts[0]}
      <mark className="bg-transparent font-medium text-foreground">{parts[1]}</mark>
      {parts[2]}
    </span>
  );
}

function ResultBody({ result, page = false }: { result: Result; page?: boolean }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="flex items-baseline gap-1.5 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{KIND[result.kind]}</span>
        {!page && (
          <>
            <span aria-hidden>·</span>
            <span className="truncate">{BOTS[result.bot].name}</span>
          </>
        )}
        <span className="tabular ml-auto shrink-0">{result.date}</span>
      </span>
      <span className="line-clamp-2 text-sm leading-[18px]">
        <Sentence parts={result.parts} />
      </span>
      {result.compacted && (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Layers aria-hidden className="size-3" strokeWidth={1.75} />
          From a condensed section
          {page && (
            <>
              <span aria-hidden>·</span>
              <span className="text-foreground underline underline-offset-2">View originals</span>
            </>
          )}
        </span>
      )}
    </span>
  );
}

const label = (r: Result) =>
  `${KIND[r.kind]}, ${BOTS[r.bot].name}, ${r.date}${r.compacted ? ', from a condensed section' : ''}: ${r.parts.join('')}`;

function Palette({
  query = 'Westbridge',
  rebuilding = false,
  selected = 'r2',
}: {
  query?: string;
  rebuilding?: boolean;
  selected?: string;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-[var(--scrim)]">
      <div className="absolute left-1/2 top-[18dvh] w-[calc(100%-2rem)] max-w-[560px] -translate-x-1/2 overflow-hidden rounded-[14px] bg-popover p-0 text-popover-foreground shadow-float ring-1 ring-foreground/8">
        <Command
          shouldFilter={false}
          loop
          value={`search:${selected}`}
          label="Search Botroom"
          className="rounded-[14px]!"
        >
          <CommandInput
            value={query}
            placeholder="Search bots, conversations and actions… or @bot to ask"
            readOnly
          />
          <CommandList className="max-h-[min(520px,66dvh)]">
            {rebuilding ? (
              <p role="status" className="px-6 py-8 text-center text-sm text-muted-foreground">
                Search is unavailable for a moment; the index is rebuilding.
              </p>
            ) : (
              <>
                <CommandGroup heading="Search">
                  {RESULTS.map((r) => (
                    <CommandItem
                      key={r.id}
                      value={`search:${r.id}`}
                      aria-label={label(r)}
                      className="items-start gap-3 py-2 [&>svg:last-child]:hidden"
                    >
                      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
                        <Face bot={r.bot} size={20} />
                      </span>
                      <ResultBody result={r} />
                    </CommandItem>
                  ))}
                  <CommandItem value="search:all" className="gap-3 py-2 [&>svg:last-child]:hidden">
                    <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
                      <Search aria-hidden className="size-4" strokeWidth={1.75} />
                    </span>
                    <span className="flex-1 text-sm">See every match for “{query}”</span>
                    <CornerDownLeft
                      aria-hidden
                      className="size-3.5 text-muted-foreground"
                      strokeWidth={1.75}
                    />
                  </CommandItem>
                </CommandGroup>
              </>
            )}
            <CommandEmpty className="hidden" />
          </CommandList>
        </Command>
      </div>
    </div>
  );
}

function Chip({
  children,
  on = false,
  caret = false,
  clear = false,
}: {
  children: ReactNode;
  on?: boolean;
  caret?: boolean;
  clear?: boolean;
}) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm',
        on
          ? 'border-foreground/60 bg-accent text-foreground'
          : 'border-border text-muted-foreground',
      )}
    >
      {children}
      {caret && <ChevronDown aria-hidden className="size-3.5" strokeWidth={1.75} />}
      {clear && <X aria-hidden className="size-3.5" strokeWidth={1.75} />}
    </button>
  );
}

function Sidebar() {
  return (
    <aside
      aria-label="Bots and groups"
      className="flex h-full w-[272px] flex-none flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
    >
      <div className="flex h-14 shrink-0 items-center gap-1 px-3">
        <span className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] bg-sidebar-accent pl-2.5 pr-2 text-base text-foreground">
          <Search aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
          <span className="flex-1">Search</span>
          <span aria-hidden className="text-xs text-muted-foreground">
            ⌘K
          </span>
        </span>
        <span className="flex size-9 items-center justify-center text-muted-foreground">
          <Plus className="size-4" strokeWidth={1.75} />
        </span>
      </div>
      <div className="flex h-9 items-center gap-2.5 px-5 text-base">
        <Bell aria-hidden className="size-4" strokeWidth={1.75} />
        <span className="flex-1">Needs you</span>
        <span className="tabular text-sm text-muted-foreground">1</span>
      </div>
      <div className="px-3 pt-1">
        {ROSTER.map((id) => (
          <div key={id} className="flex h-[52px] items-center gap-3 rounded-[10px] px-2.5">
            <Face bot={id} size={32} />
            <span className="truncate text-base font-medium">{BOTS[id].name}</span>
          </div>
        ))}
      </div>
    </aside>
  );
}

const FILTERS_WIDE = ['Kind', 'Date', 'Person', 'Artifact'];

function PageBody({ state }: { state: 'results' | 'empty' | 'rebuilding' }) {
  const botFilter = state === 'empty';
  const query = state === 'empty' ? 'Bedforn' : 'Westbridge';
  const byBot = ['butler', 'budget', 'pa'] as BotId[];
  return (
    <div
      className={cn(
        'mx-auto flex w-full flex-col gap-5',
        phone ? 'px-4 pb-8 pt-3' : 'max-w-[720px] px-8 pb-12 pt-10',
      )}
    >
      {!phone && <h1 className="text-xl font-semibold">Search</h1>}
      <div className="flex h-11 items-center gap-2.5 rounded-[12px] border border-input px-3.5">
        <Search aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
        <span className="flex-1 text-base">{query}</span>
        <X aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
      </div>
      <div
        className={cn(
          'flex items-center gap-2',
          phone ? '-mx-4 overflow-hidden px-4' : 'flex-wrap',
        )}
      >
        {botFilter ? (
          <Chip on clear>
            <Face bot="chef" size={16} />
            Chef
          </Chip>
        ) : (
          <Chip caret>Bot</Chip>
        )}
        {FILTERS_WIDE.map((f) => (
          <Chip key={f} caret>
            {f}
          </Chip>
        ))}
      </div>
      {state === 'results' && (
        <>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span role="status">6 matches in 3 bots</span>
            <span className="flex items-center gap-2">
              Group by{' '}
              <span className="flex rounded-full border border-border p-0.5 text-sm">
                <span className="rounded-full bg-accent px-2.5 py-0.5 text-foreground">Bot</span>
                <span className="px-2.5 py-0.5">Kind</span>
                <span className="px-2.5 py-0.5">Date</span>
              </span>
            </span>
          </div>
          <div role="listbox" aria-label="Search results" className="flex flex-col gap-6">
            {byBot.map((bot) => {
              const rows = RESULTS.filter((r) => r.bot === bot);
              return (
                <section key={bot} aria-label={BOTS[bot].name} className="flex flex-col">
                  <h2 className="flex items-center gap-2 px-2 pb-1 text-sm font-medium">
                    <Face bot={bot} size={20} />
                    {BOTS[bot].name}
                    <span className="tabular text-xs font-normal text-muted-foreground">
                      {rows.length}
                    </span>
                  </h2>
                  <div className="flex flex-col">
                    {rows.map((r, i) => (
                      <Fragment key={r.id}>
                        <div
                          role="option"
                          aria-selected={r.id === 'r2'}
                          aria-label={label(r)}
                          style={accent(r.bot)}
                          className={cn(
                            'flex items-start gap-3 rounded-[10px] px-2 py-2.5',
                            r.id === 'r2' && 'bg-accent',
                          )}
                        >
                          <ResultBody result={r} page />
                        </div>
                        {i < rows.length - 1 && (
                          <div aria-hidden className="mx-2 h-px bg-border/60" />
                        )}
                      </Fragment>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
      {state === 'empty' && (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <Face bot="chef" size={96} />
          <p className="text-lg font-semibold">Nothing matches that in this bot</p>
          <p className="max-w-[40ch] text-sm text-muted-foreground">
            Chef has nothing with “Bedforn”. Another bot might.
          </p>
          <button
            type="button"
            className="h-9 rounded-[10px] border border-border px-4 text-base text-foreground"
          >
            Search every bot
          </button>
        </div>
      )}
      {state === 'rebuilding' && (
        <p role="status" className="py-16 text-center text-sm text-muted-foreground">
          Search is unavailable for a moment; the index is rebuilding.
        </p>
      )}
    </div>
  );
}

function Page({ state }: { state: 'results' | 'empty' | 'rebuilding' }) {
  if (phone) {
    return (
      <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
        <header className="flex h-14 shrink-0 items-center gap-1 border-b border-border px-2">
          <span className="flex size-10 items-center justify-center">
            <ArrowLeft aria-hidden className="size-5" strokeWidth={1.75} />
          </span>
          <h1 className="text-lg font-semibold">Search</h1>
        </header>
        <main className="min-h-0 flex-1 overflow-hidden">
          <PageBody state={state} />
        </main>
      </div>
    );
  }
  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      <Sidebar />
      <main className="min-w-0 flex-1 overflow-hidden">
        <PageBody state={state} />
      </main>
    </div>
  );
}

function Room({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      {!phone && <Sidebar />}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
          <Face bot="butler" size={28} />
          <span className="text-base font-medium">ButlerBot</span>
        </header>
        <div className="mx-auto flex w-full max-w-[720px] flex-1 flex-col gap-4 p-6 text-[15px] leading-6">
          <p className="max-w-[80%] self-end rounded-[14px] bg-accent px-4 py-2">
            Submit the Westbridge registration. The form is in Drive.
          </p>
          <p className="max-w-[85%]">
            Filled in and signed. I’ll post it today and send you the tracking number.
          </p>
          <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <SquarePen aria-hidden className="size-4" strokeWidth={1.75} />
            Writing the cover note
          </span>
        </div>
      </main>
      {children}
    </div>
  );
}

function App() {
  switch (board) {
    case 'palette-rebuilding':
      return (
        <Room>
          <Palette rebuilding />
        </Room>
      );
    case 'page':
      return <Page state="results" />;
    case 'page-empty':
      return <Page state="empty" />;
    case 'page-rebuilding':
      return <Page state="rebuilding" />;
    default:
      return (
        <Room>
          <Palette />
        </Room>
      );
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
