import '../src/lib/zod-config';
import { StrictMode, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Check, Globe, Info, Mail, X } from 'lucide-react';

import { BotFace } from '../src/faces/BotFace';
import { COLOR_HEX, type FaceSpec } from '../src/faces/face-spec';
import { textOn } from '../src/lib/contrast';
import { cn } from '../src/lib/utils';
import '../src/index.css';

const params = new URLSearchParams(location.search);
const board =
  (['pending', 'marked', 'settled'] as const).find((b) => b === params.get('board')) ?? 'pending';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.classList.toggle('dark', theme === 'dark');

const BUTLER: FaceSpec = { v: 1, body: 'squircle', color: 'red', eyes: 'pill', eyeScale: 1 };
const accent = {
  '--bot': COLOR_HEX.red,
  '--bot-foreground': textOn(COLOR_HEX.red),
} as CSSProperties;

type Origin = 'named' | 'proposed' | 'page';
type Line = { kind: 'send' | 'read'; what: string; origin: Origin };
const ORIGIN_WORDS: Record<Origin, string> = {
  named: 'You named it',
  proposed: 'ButlerBot proposes',
  page: 'Came from a page it read',
};

const PENDING: Line[] = [
  { kind: 'send', what: 'Send email to sam@example.com', origin: 'named' },
  { kind: 'read', what: 'Read airbnb.com', origin: 'proposed' },
];
const MARKED: Line[] = [
  { kind: 'send', what: 'Send email to sam@example.com', origin: 'named' },
  { kind: 'read', what: 'Read airbnb.com', origin: 'proposed' },
  { kind: 'read', what: 'Read stays-deals.example', origin: 'page' },
];

function Bubble({ children }: { children: string }) {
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
function Reply({ children }: { children: string }) {
  return (
    <div className="flex gap-3 pt-3">
      <span className="inline-flex w-5 shrink-0 pt-0.5">
        <BotFace face={BUTLER} state="idle" size={20} label="ButlerBot" />
      </span>
      <p className="min-w-0 flex-1 text-body">{children}</p>
    </div>
  );
}

function LineRow({ line }: { line: Line }) {
  const Icon = line.kind === 'send' ? Mail : Globe;
  return (
    <li data-line data-origin={line.origin} className="flex items-start gap-3 py-2">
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

function Button({ tone, children }: { tone: 'primary' | 'secondary'; children: ReactNode }) {
  return (
    <button
      type="button"
      className={cn(
        'h-9 rounded-[8px] px-3.5 text-base font-medium sm:h-8',
        tone === 'primary'
          ? 'bg-primary text-primary-foreground hover:bg-primary/90 sm:order-last'
          : 'border border-input bg-transparent text-foreground hover:bg-accent',
      )}
    >
      {children}
    </button>
  );
}

function TaskCard({ lines, late }: { lines: Line[]; late?: boolean }) {
  return (
    <article
      tabIndex={0}
      aria-label={`ButlerBot needs ${lines.length} things for this task`}
      className="group/card threshold-line relative mt-4 rounded-[14px] border border-border bg-card p-4 text-card-foreground shadow-card outline-none focus-visible:ring-2 focus-visible:ring-foreground/70"
    >
      <div className="flex flex-col">
        <header className="flex h-5 items-center gap-2">
          <BotFace face={BUTLER} state="idle" size={20} label="ButlerBot" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground">
            ButlerBot has a plan
          </span>
          <span className="tabular shrink-0 text-xs text-muted-foreground">10:42</span>
        </header>
        <h2 className="mt-3 text-lg font-[550] text-foreground">
          {lines.length === 1
            ? 'This task needs 1 thing from you'
            : `This task needs ${lines.length} things from you`}
        </h2>
        <div className="mt-1 flex flex-col gap-2 text-base text-muted-foreground">
          <p className="text-sm">
            ButlerBot says: compare your six stays and mail the sheet to Sam.
          </p>
          {late && (
            <p className="flex items-start gap-2 text-sm text-foreground/90" data-late>
              <Info aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
              ButlerBot has already read outside content. Check each line: some of them did not come
              from you.
            </p>
          )}
          <ul className="divide-y divide-border/60">
            {lines.map((line) => (
              <LineRow key={line.what} line={line} />
            ))}
          </ul>
          <p className="text-sm">Each one ends with this task. Anything not listed still asks.</p>
        </div>
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          <Button tone="secondary">Don’t go ahead</Button>
          <Button tone="primary">Go ahead</Button>
        </div>
      </div>
    </article>
  );
}

function Record({
  icon: Icon,
  verb,
  what,
  after,
  children,
}: {
  icon: typeof Check;
  verb: string;
  what: string;
  after?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mt-3 flex min-h-8 items-start gap-3 rounded-[10px] py-1 text-sm">
      <span className="flex w-5 shrink-0 justify-center pt-0.5">
        <Icon aria-hidden className="size-3.5 text-muted-foreground" strokeWidth={2} />
      </span>
      <p className="min-w-0 flex-1 text-muted-foreground">
        <span className="text-foreground/90">{verb}</span>
        {what ? ` ${what}` : ''}
        {after}
        {children}
      </p>
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex h-dvh flex-col bg-background text-foreground" style={accent}>
      <header className="absolute inset-x-0 top-0 z-20 flex h-16 items-center justify-center px-3">
        <div className="flex h-10 items-center rounded-full border border-border bg-card/95 pl-1.5 pr-3 shadow-float">
          <span className="flex items-center gap-2">
            <BotFace face={BUTLER} state="idle" size={28} label="ButlerBot" />
            <span className="text-base font-medium">ButlerBot</span>
          </span>
        </div>
      </header>
      <div className="scroll-quiet absolute inset-0 overflow-y-auto pb-28 pt-16">
        <div className="mx-auto flex w-full max-w-[720px] flex-col px-4 sm:px-6">{children}</div>
      </div>
      <div className="absolute inset-x-0 bottom-0 z-10 px-4 pb-4 sm:px-6">
        <div className="mx-auto flex h-14 max-w-[720px] items-center rounded-[28px] border border-border bg-card px-5 text-base text-muted-foreground shadow-float">
          Message ButlerBot
        </div>
      </div>
    </div>
  );
}

const REQUEST =
  'Compare the six stays in my booking.com tabs in a sheet and mail it to sam@example.com.';
const PLAN = 'On it. I will compare the six stays, make the sheet and mail it to Sam.';

function Board() {
  if (board === 'settled') {
    return (
      <Frame>
        <Bubble>{REQUEST}</Bubble>
        <Reply>{PLAN}</Reply>
        <Record
          icon={Check}
          verb="You let ButlerBot send to sam@example.com and read airbnb.com for this task"
          what=""
          after={
            <>
              {' '}
              ·{' '}
              <button type="button" className="underline underline-offset-2 hover:text-foreground">
                Undo
              </button>
            </>
          }
        />
        <Bubble>Same again for next weekend, but tell Naledi instead.</Bubble>
        <Reply>I will compare those stays and mail the sheet to Naledi.</Reply>
        <Record icon={X} verb="You declined the plan:" what="send to naledi@example.com · 10:44" />
      </Frame>
    );
  }
  return (
    <Frame>
      <Bubble>{REQUEST}</Bubble>
      <Reply>{PLAN}</Reply>
      <TaskCard lines={board === 'marked' ? MARKED : PENDING} late={board === 'marked'} />
    </Frame>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Board />
  </StrictMode>,
);
