import '../src/lib/zod-config';
import { StrictMode, useState, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  CalendarClock,
  Check,
  CircleDollarSign,
  Flag,
  Globe,
  Mail,
  Monitor,
  Pause,
  X,
} from 'lucide-react';

import { BotFace } from '../src/faces/BotFace';
import { COLOR_HEX, type FaceSpec } from '../src/faces/face-spec';
import { textOn } from '../src/lib/contrast';
import { cn } from '../src/lib/utils';
import '../src/index.css';

const BOARDS = ['pending', 'adjust', 'working', 'waiting', 'limit', 'work'] as const;
type Board = (typeof BOARDS)[number];
const BOARD_NAMES: Record<Board, string> = {
  pending: '1 · The card',
  adjust: '2 · Changing the end or limit',
  working: '3 · Approved, working while away',
  waiting: '4 · A step outside the plan',
  limit: '5 · Spend limit reached',
  work: '6 · Work tab',
};

const params = new URLSearchParams(location.search);
const initialBoard = BOARDS.find((b) => b === params.get('board')) ?? 'pending';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.classList.toggle('dark', theme === 'dark');

const PA: FaceSpec = { v: 1, body: 'squircle', color: 'teal', eyes: 'pill', eyeScale: 1 };
const accent = {
  '--bot': COLOR_HEX.teal,
  '--bot-foreground': textOn(COLOR_HEX.teal),
} as CSSProperties;

type Origin = 'named' | 'proposed';
type Line = { icon: typeof Mail; what: string; origin: Origin };
const ORIGIN_WORDS: Record<Origin, string> = { named: 'You named it', proposed: 'PA proposes' };
const LINES: Line[] = [
  { icon: Mail, what: 'Email hello@warmhome.example', origin: 'named' },
  { icon: Mail, what: 'Email quotes@westbridgeheating.example', origin: 'named' },
  { icon: Mail, what: 'Email service@flowline.example', origin: 'named' },
  { icon: Globe, what: 'Read checkatrade.com to compare reviews', origin: 'proposed' },
];

const END_CHOICES = [
  'Fri 27 Nov · 7 days',
  'Mon 30 Nov · 10 days',
  'Fri 4 Dec · 14 days',
  'Mon 21 Dec · 30 days',
];
const SPEND_CHOICES = ['$2', '$5', '$10', '$20'];

function Bubble({ children }: { children: string }) {
  return (
    <div className="flex flex-col items-end gap-1 pt-3">
      <div className="max-w-[80%] rounded-[18px] bg-bot-bubble px-4 py-2.5 text-body text-bot-bubble-foreground">
        {children}
      </div>
    </div>
  );
}

function Reply({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-3 pt-3">
      <span className="inline-flex w-5 shrink-0 pt-0.5">
        <BotFace face={PA} state="idle" size={20} label="PA" />
      </span>
      <div className="min-w-0 flex-1 text-body">{children}</div>
    </div>
  );
}

function Day({ children }: { children: string }) {
  return <p className="tabular pt-6 text-center text-xs text-muted-foreground">{children}</p>;
}

function Status({ children }: { children: string }) {
  return (
    <p className="flex items-center gap-3 pt-3 text-sm text-muted-foreground">
      <span className="inline-flex w-5 justify-center">
        <BotFace face={PA} state="idle" size={16} label="PA" />
      </span>
      {children}
    </p>
  );
}

function Button({
  tone,
  children,
  onClick,
}: {
  tone: 'primary' | 'secondary' | 'quiet';
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'h-9 rounded-[8px] px-3.5 text-base font-medium sm:h-8',
        tone === 'primary'
          ? 'bg-primary text-primary-foreground hover:bg-primary/90 sm:order-last'
          : tone === 'secondary'
            ? 'border border-input bg-transparent text-foreground hover:bg-accent'
            : 'text-muted-foreground underline underline-offset-2 hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

function LineRow({ line }: { line: Line }) {
  const Icon = line.icon;
  return (
    <li className="flex items-start gap-3 py-2">
      <Icon
        aria-hidden
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        strokeWidth={1.75}
      />
      <span className="min-w-0 flex-1">
        <span className="block text-base font-medium text-foreground">{line.what}</span>
        <span
          className={cn(
            'block text-sm',
            line.origin === 'named' ? 'text-muted-foreground' : 'text-foreground/90',
          )}
        >
          {ORIGIN_WORDS[line.origin]}
        </span>
      </span>
    </li>
  );
}

function Bound({
  icon: Icon,
  label,
  value,
  choices,
  open,
  onOpen,
  onChoose,
}: {
  icon: typeof Mail;
  label: string;
  value: string;
  choices: string[];
  open: boolean;
  onOpen: () => void;
  onChoose: (value: string) => void;
}) {
  return (
    <div className="flex items-start gap-3 py-2">
      <Icon
        aria-hidden
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        strokeWidth={1.75}
      />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-base">
          <span className="text-muted-foreground">{label}</span>
          <span className="tabular font-medium text-foreground">{value}</span>
          {!open && (
            <button
              type="button"
              onClick={onOpen}
              className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
            >
              Change
            </button>
          )}
        </p>
        {open && (
          <div role="radiogroup" aria-label={label} className="mt-2 flex flex-wrap gap-2">
            {choices.map((choice) => (
              <button
                key={choice}
                type="button"
                role="radio"
                aria-checked={choice === value}
                onClick={() => onChoose(choice)}
                className={cn(
                  'tabular h-8 rounded-full border px-3 text-sm',
                  choice === value
                    ? 'border-foreground/70 bg-accent font-medium text-foreground'
                    : 'border-input text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {choice}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function MandateCard({
  adjusting,
  onDecide,
}: {
  adjusting: boolean;
  onDecide: (choice: 'allow' | 'deny', end: string, spend: string) => void;
}) {
  const [end, setEnd] = useState(END_CHOICES[0]!);
  const [spend, setSpend] = useState(SPEND_CHOICES[1]!);
  const [openEnd, setOpenEnd] = useState<boolean>();
  const [openSpend, setOpenSpend] = useState<boolean>();
  return (
    <article
      tabIndex={0}
      aria-label="PA has a plan to keep working on the boiler quotes while you are away"
      className="group/card threshold-line relative mt-4 rounded-[14px] border border-border bg-card p-4 text-card-foreground shadow-card outline-none focus-visible:ring-2 focus-visible:ring-foreground/70"
    >
      <header className="flex h-5 items-center gap-2">
        <BotFace face={PA} state="idle" size={20} label="PA" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground">
          PA has a plan for the next few days
        </span>
        <span className="tabular shrink-0 text-xs text-muted-foreground">09:14</span>
      </header>
      <h2 className="mt-3 text-lg font-[550] text-foreground">
        Keep working on this while you’re away?
      </h2>
      <div className="mt-1 flex flex-col gap-2 text-base text-muted-foreground">
        <p className="text-sm">
          PA says: I’ll ask three companies for a boiler service quote, chase anyone who hasn’t
          answered, and put the quotes side by side.
        </p>
        <p className="flex items-start gap-3 pt-1 text-sm text-foreground/90">
          <Flag
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
          <span>Done when three written quotes are in the Library, compared.</span>
        </p>
        <p className="pt-2 text-sm font-medium text-foreground">It needs these from you</p>
        <ul className="divide-y divide-border/60">
          {LINES.map((line) => (
            <LineRow key={line.what} line={line} />
          ))}
        </ul>
        <div className="divide-y divide-border/60 border-t border-border/60">
          <Bound
            icon={CalendarClock}
            label="Until"
            value={end}
            choices={END_CHOICES}
            open={openEnd ?? adjusting}
            onOpen={() => setOpenEnd(true)}
            onChoose={(value) => {
              setEnd(value);
              setOpenEnd(false);
            }}
          />
          <Bound
            icon={CircleDollarSign}
            label="Spend up to"
            value={spend}
            choices={SPEND_CHOICES}
            open={openSpend ?? adjusting}
            onOpen={() => setOpenSpend(true)}
            onChoose={(value) => {
              setSpend(value);
              setOpenSpend(false);
            }}
          />
          <p className="flex items-start gap-3 py-2 text-sm">
            <Monitor
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
            />
            <span>
              Works on PA’s own computer. It never pays, deletes your things, changes settings or
              emails anyone not listed. Anything else waits for you.
            </span>
          </p>
        </div>
        <p className="text-sm">
          It all ends when the quotes are in, on the date above, or when you press Stop.
        </p>
      </div>
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button tone="secondary" onClick={() => onDecide('deny', end, spend)}>
          Don’t go ahead
        </Button>
        <Button tone="primary" onClick={() => onDecide('allow', end, spend)}>
          Go ahead
        </Button>
      </div>
    </article>
  );
}

function Record({ icon: Icon, children }: { icon: typeof Check; children: ReactNode }) {
  return (
    <div className="mt-3 flex min-h-8 items-start gap-3 rounded-[10px] py-1 text-sm">
      <span className="flex w-5 shrink-0 justify-center pt-0.5">
        <Icon aria-hidden className="size-3.5 text-muted-foreground" strokeWidth={2} />
      </span>
      <p className="min-w-0 flex-1 text-muted-foreground">{children}</p>
    </div>
  );
}

function Link({ children, onClick }: { children: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="underline underline-offset-2 hover:text-foreground"
    >
      {children}
    </button>
  );
}

function Approved({ end, spend, onStop }: { end: string; spend: string; onStop: () => void }) {
  return (
    <Record icon={Check}>
      <span className="text-foreground/90">
        You let PA work on the boiler quotes until {end.split(' · ')[0]}, spending up to {spend}
      </span>
      {' · '}
      <Link onClick={onStop}>Stop</Link>
    </Record>
  );
}

const REQUEST =
  'Get me three quotes for the boiler service by Friday. Ask hello@warmhome.example, quotes@westbridgeheating.example and service@flowline.example.';
const PLAN =
  'On it. Most of this is waiting for replies, so I’ll keep at it over the next few days without you.';

function Progress() {
  return (
    <>
      <Day>Mon 23 Nov</Day>
      <Reply>
        <p>
          I’ve asked all three. WarmHome answered within the hour: $145 for an annual service,
          Thursday or Friday next week.
        </p>
      </Reply>
      <Day>Wed 25 Nov</Day>
      <Reply>
        <p>
          Westbridge Heating quoted $160 including a flue gas check. Flowline hasn’t replied, so I
          sent one follow-up this morning.
        </p>
      </Reply>
    </>
  );
}

function Frame({
  children,
  board,
  setBoard,
}: {
  children: ReactNode;
  board: Board;
  setBoard: (board: Board) => void;
}) {
  return (
    <div className="relative flex h-dvh flex-col bg-background text-foreground" style={accent}>
      <header className="absolute inset-x-0 top-0 z-20 flex h-16 items-center justify-center px-3">
        <div className="flex h-10 items-center rounded-full border border-border bg-card/95 pl-1.5 pr-3 shadow-float">
          <span className="flex items-center gap-2">
            <BotFace face={PA} state="idle" size={28} label="PA" />
            <span className="text-base font-medium">PA</span>
          </span>
        </div>
      </header>
      <div className="scroll-quiet absolute inset-0 overflow-y-auto pb-28 pt-16">
        <div className="mx-auto flex w-full max-w-[720px] flex-col px-4 sm:px-6">{children}</div>
      </div>
      <div className="absolute inset-x-0 bottom-0 z-10 px-4 pb-4 sm:px-6">
        <div className="mx-auto flex h-14 max-w-[720px] items-center rounded-[28px] border border-border bg-card px-5 text-base text-muted-foreground shadow-float">
          Message PA
        </div>
      </div>
      <BoardPicker board={board} setBoard={setBoard} />
    </div>
  );
}

function BoardPicker({ board, setBoard }: { board: Board; setBoard: (board: Board) => void }) {
  const go = (next: Board) => {
    setBoard(next);
    const url = new URL(location.href);
    url.searchParams.set('board', next);
    history.replaceState(null, '', url);
  };
  return (
    <>
      <select
        aria-label="Comps"
        value={board}
        onChange={(event) => go(event.target.value as Board)}
        className="fixed left-2 top-2 z-30 h-7 max-w-[120px] rounded-[6px] border border-dashed border-input bg-background text-xs sm:hidden"
      >
        {BOARDS.map((name) => (
          <option key={name} value={name}>
            {BOARD_NAMES[name]}
          </option>
        ))}
      </select>
      <nav
        aria-label="Comps"
        className="fixed left-3 top-3 z-30 hidden max-w-[calc(100vw-24px)] flex-wrap gap-1 rounded-[10px] border border-dashed border-input bg-background/95 p-1 text-xs sm:flex"
      >
        {BOARDS.map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => go(name)}
            aria-current={name === board}
            className={cn(
              'rounded-[6px] px-2 py-1',
              name === board
                ? 'bg-accent font-medium text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {BOARD_NAMES[name]}
          </button>
        ))}
      </nav>
    </>
  );
}

function Conversation({
  board,
  setBoard,
}: {
  board: Exclude<Board, 'work'>;
  setBoard: (board: Board) => void;
}) {
  const [settled, setSettled] = useState<null | {
    choice: 'allow' | 'deny' | 'stopped';
    end: string;
    spend: string;
  }>(
    board === 'pending' || board === 'adjust'
      ? null
      : { choice: 'allow', end: END_CHOICES[0]!, spend: SPEND_CHOICES[1]! },
  );
  const stop = () => setSettled((s) => s && { ...s, choice: 'stopped' });
  return (
    <Frame board={board} setBoard={setBoard}>
      <Day>Sun 22 Nov</Day>
      <Bubble>{REQUEST}</Bubble>
      <Reply>
        <p>{PLAN}</p>
      </Reply>
      {!settled && (
        <MandateCard
          key={board}
          adjusting={board === 'adjust'}
          onDecide={(choice, end, spend) => setSettled({ choice, end, spend })}
        />
      )}
      {settled?.choice === 'deny' && (
        <Record icon={X}>
          <span className="text-foreground/90">You declined the plan.</span> PA will only work on
          this while you’re here.
        </Record>
      )}
      {settled?.choice === 'stopped' && (
        <Record icon={Pause}>
          <span className="text-foreground/90">You stopped PA’s work on the boiler quotes.</span>{' '}
          Nothing it was allowed for this goal still stands.
        </Record>
      )}
      {settled?.choice === 'allow' && (
        <>
          <Approved end={settled.end} spend={settled.spend} onStop={stop} />
          {board === 'pending' || board === 'adjust' ? (
            <Status>Working on the boiler quotes</Status>
          ) : (
            <Progress />
          )}
          {board === 'working' && (
            <Status>Waiting for Flowline · checks again Thu 26 Nov, 09:00</Status>
          )}
          {board === 'waiting' && (
            <>
              <Day>Thu 26 Nov</Day>
              <Reply>
                <p>
                  Flowline will only quote after seeing photos of the boiler, and they want them
                  sent by WhatsApp to +44 7700 900123. That number isn’t on the plan, so I haven’t
                  sent anything.
                </p>
                <p className="pt-3">
                  The other two quotes are in the Library, side by side. Should I send them the
                  photos from your last service report, or leave Flowline out?
                </p>
              </Reply>
              <Status>Waiting for you</Status>
            </>
          )}
          {board === 'limit' && (
            <>
              <Day>Thu 26 Nov</Day>
              <Record icon={CircleDollarSign}>
                <span className="text-foreground/90">
                  PA reached the $5 limit for the boiler quotes and stopped.
                </span>{' '}
                Two quotes are in; Flowline still hasn’t answered. <Link>Allow $5 more</Link>
                {' · '}
                <Link onClick={stop}>Stop</Link>
              </Record>
              <Status>Waiting for you</Status>
            </>
          )}
        </>
      )}
    </Frame>
  );
}

function WorkTab({ setBoard }: { setBoard: (board: Board) => void }) {
  return (
    <div className="flex h-dvh justify-end bg-background text-foreground" style={accent}>
      <BoardPicker board="work" setBoard={setBoard} />
      <aside className="flex h-full w-full max-w-[380px] flex-col gap-4 border-l border-border bg-background px-4 pt-16">
        <div className="flex flex-col items-center gap-2">
          <BotFace face={PA} state="idle" size={56} label="PA" />
          <p className="text-lg font-[550]">PA</p>
        </div>
        <nav className="flex gap-4 border-b border-border text-base text-muted-foreground">
          {['Details', 'Memory', 'Work', 'Library', 'Trust'].map((tab) => (
            <span
              key={tab}
              className={cn(
                'pb-2',
                tab === 'Work' && 'border-b-2 border-foreground font-medium text-foreground',
              )}
            >
              {tab}
            </span>
          ))}
        </nav>
        <section className="rounded-[10px] bg-card p-3">
          <div className="flex items-start gap-2">
            <p className="min-w-0 flex-1 text-base font-medium">Boiler service quotes</p>
            <span className="shrink-0 rounded-full bg-background px-2 py-0.5 text-xs text-muted-foreground">
              Working on its own
            </span>
          </div>
          <div className="flex flex-col gap-1 pt-1 text-sm text-muted-foreground">
            <span>Done when three written quotes are in the Library, compared</span>
            <span>Next: chase Flowline · Thu 26 Nov, 09:00</span>
            <span className="tabular">Until Fri 27 Nov · $1.20 of $5 spent</span>
            <span>
              Can email WarmHome, Westbridge Heating and Flowline, and read checkatrade.com
            </span>
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className="h-8 rounded-[8px] border border-input px-3 text-sm font-medium hover:bg-accent"
            >
              Stop
            </button>
            <button
              type="button"
              className="h-8 rounded-[8px] px-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              Open conversation
            </button>
          </div>
        </section>
        <section className="rounded-[10px] bg-card p-3">
          <div className="flex items-start gap-2">
            <p className="min-w-0 flex-1 text-base font-medium">Renew the car tax</p>
            <span className="shrink-0 rounded-full bg-background px-2 py-0.5 text-xs text-muted-foreground">
              Waiting
            </span>
          </div>
          <div className="flex flex-col gap-1 pt-1 text-sm text-muted-foreground">
            <span>Next: check the reminder letter arrived · Mon 30 Nov</span>
          </div>
        </section>
        <p className="px-1 text-sm text-muted-foreground">
          This is the bot’s own ledger. A goal you approved shows what it may do and until when.
        </p>
      </aside>
    </div>
  );
}

function App() {
  const [board, setBoard] = useState<Board>(initialBoard);
  if (board === 'work') return <WorkTab setBoard={setBoard} />;
  return <Conversation key={board} board={board} setBoard={setBoard} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
