import '../src/lib/zod-config';
import { StrictMode, useState, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Clock,
  Code,
  Copy,
  Download,
  Ellipsis,
  FilePlus2,
  FileText,
  History,
  Link2,
  Maximize2,
  MoreHorizontal,
  PanelsTopLeft,
  Search,
  ShieldAlert,
  SquarePen,
  Trash2,
  Users,
  X,
} from 'lucide-react';

import { BotFace } from '../src/faces/BotFace';
import { COLOR_HEX, type FaceSpec } from '../src/faces/face-spec';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../src/components/ui/alert-dialog';
import { Button } from '../src/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../src/components/ui/dropdown-menu';
import { Group as SettingsGroup, LinkRow, QuietSelect, Row as SettingsRow } from '../src/forms';
import { Group as PanelGroup } from '../src/forms';
import { Section } from '../src/panel/rows';
import { textOn } from '../src/lib/contrast';
import { cn } from '../src/lib/utils';
import '../src/index.css';
import './group-comps.css';
import './rung3b-pages-comps.css';

const params = new URLSearchParams(location.search);
const comp = params.get('comp') ?? 'row';
const state = params.get('state') ?? '';
const phone = params.get('viewport') === 'phone';
const marked = params.get('marked') === '1';
const kept = params.get('kept') === '1';
type Visibility = 'owner' | 'household' | 'network';
const visibility =
  (['owner', 'household', 'network'] as const).find((v) => v === params.get('visibility')) ??
  'owner';
type DialogKind = 'scripts' | 'delete';
const firstDialog =
  (['scripts', 'delete'] as const).find((d) => d === params.get('dialog')) ?? null;
document.documentElement.classList.toggle('dark', params.get('theme') === 'dark');

const DEVBOT: FaceSpec = { v: 1, body: 'pebble', color: 'sky', eyes: 'pill', eyeScale: 1 };
const OTHERS: { name: string; face: FaceSpec }[] = [
  { name: 'ButlerBot', face: { v: 1, body: 'squircle', color: 'red', eyes: 'pill', eyeScale: 1 } },
  { name: 'DevBot', face: DEVBOT },
  { name: 'BudgetBot', face: { v: 1, body: 'cloud', color: 'violet', eyes: 'pill', eyeScale: 1 } },
  { name: 'PA', face: { v: 1, body: 'blob', color: 'green', eyes: 'pill', eyeScale: 1 } },
];
const accent = {
  '--bot': COLOR_HEX.sky,
  '--bot-foreground': textOn(COLOR_HEX.sky),
} as CSSProperties;
function previewPage() {
  const next = new URLSearchParams(location.search);
  next.set('comp', 'bar');
  next.delete('state');
  next.delete('dialog');
  return `?${next}`;
}

const TITLE = 'Three laptops compared';

const WHO: Record<Visibility, { label: string; help: string }> = {
  owner: { label: 'Only you', help: 'After you sign in' },
  household: { label: 'Your household', help: 'Any account in this workspace' },
  network: {
    label: 'Anyone on this network',
    help: 'No sign-in. For a television or a guest’s phone',
  },
};
const WHO_SHORT: Record<Visibility, string> = {
  owner: 'Only you',
  household: 'Household',
  network: 'This network',
};
const ITEM = 'min-h-11 md:min-h-8';

function PageMenuItems({
  where,
  visibilityNow,
  openHref,
  isKept,
  scriptsOff,
  sub,
  ask,
}: {
  where: 'bar' | 'library';
  visibilityNow: Visibility;
  openHref?: string;
  isKept: boolean;
  scriptsOff: boolean;
  sub: string;
  ask: (d: DialogKind) => void;
}) {
  const [picked, setPicked] = useState<Visibility>();
  const who = picked ?? visibilityNow;
  const pick = (next: Visibility) => setPicked(next);
  return (
    <>
      {where === 'bar' && (
        <>
          <DropdownMenuGroup>
            <DropdownMenuLabel className="px-2 py-1.5 text-xs">
              Version 3 of 3 · {isKept ? 'Kept, no expiry' : 'Expires 11 Dec'}
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
        </>
      )}
      {where === 'library' && (
        <DropdownMenuItem
          className={ITEM}
          disabled={!openHref}
          render={openHref ? <a href={openHref} aria-label="Open" /> : undefined}
        >
          <ArrowUpRight aria-hidden strokeWidth={1.75} />
          Open
        </DropdownMenuItem>
      )}
      <DropdownMenuItem className={ITEM}>
        <Link2 aria-hidden strokeWidth={1.75} />
        Copy link
      </DropdownMenuItem>
      {where === 'bar' && (
        <DropdownMenuSub defaultOpen={sub === 'versions'}>
          <DropdownMenuSubTrigger className={ITEM}>
            <History aria-hidden strokeWidth={1.75} />
            Versions
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-56">
            <DropdownMenuRadioGroup value="3">
              <DropdownMenuRadioItem value="3" className={ITEM}>
                Version 3<span className="ml-auto pr-2 text-xs text-muted-foreground">now</span>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="2" className={ITEM}>
                Version 2
                <span className="ml-auto pr-2 text-xs text-muted-foreground">2 days ago</span>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="1" className={ITEM}>
                Version 1
                <span className="ml-auto pr-2 text-xs text-muted-foreground">4 days ago</span>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      {where === 'bar' && (
        <DropdownMenuItem className={ITEM}>
          <Code aria-hidden strokeWidth={1.75} />
          View source
        </DropdownMenuItem>
      )}
      {where === 'bar' && (
        <DropdownMenuItem className={ITEM}>
          <Download aria-hidden strokeWidth={1.75} />
          Download
        </DropdownMenuItem>
      )}
      <DropdownMenuSub defaultOpen={sub === 'who'}>
        <DropdownMenuSubTrigger className={ITEM}>
          <Users aria-hidden strokeWidth={1.75} />
          Who can open
          <span className="ml-auto pr-1 text-xs text-muted-foreground">{WHO_SHORT[who]}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-72">
          <DropdownMenuRadioGroup value={who} onValueChange={(v) => pick(v as Visibility)}>
            {(Object.keys(WHO) as Visibility[]).map((v) => (
              <DropdownMenuRadioItem
                key={v}
                value={v}
                className="min-h-12 items-start py-2 md:min-h-10"
              >
                <span className="flex flex-col">
                  <span>{WHO[v].label}</span>
                  <span className="text-xs text-muted-foreground">{WHO[v].help}</span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {where === 'bar' && scriptsOff && (
        <DropdownMenuItem className={ITEM} onClick={() => ask('scripts')}>
          <ShieldAlert aria-hidden strokeWidth={1.75} />
          Turn scripts on…
        </DropdownMenuItem>
      )}
      <DropdownMenuItem className={ITEM}>
        <Clock aria-hidden strokeWidth={1.75} />
        {isKept ? 'Let it expire' : 'Keep this page'}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" className={ITEM} onClick={() => ask('delete')}>
        <Trash2 aria-hidden strokeWidth={1.75} />
        Delete page…
      </DropdownMenuItem>
    </>
  );
}

const DIALOGS: Record<
  DialogKind,
  {
    title: string;
    body: ReactNode;
    facts?: [string, string][];
    go: string;
    stay: string;
    destructive?: boolean;
  }
> = {
  scripts: {
    title: 'Turn scripts on for this version?',
    body: 'DevBot made this page after reading outside content. A script on this page could send what it shows to a server on the internet.',
    facts: [
      ['Allows', 'The page’s own code runs, so charts, filters and calculators work.'],
      [
        'Applies to',
        'Version 3 only. A newer version made after outside content starts with scripts off again.',
      ],
    ],
    go: 'Turn scripts on',
    stay: 'Keep scripts off',
  },
  delete: {
    title: 'Delete this page?',
    body: 'Every version, its sharing and the link are removed now. The link will say “This page was deleted.”',
    go: 'Delete page',
    stay: 'Cancel',
    destructive: true,
  },
};

function Ask({ kind, onClose }: { kind: DialogKind | null; onClose: () => void }) {
  const copy = DIALOGS[kind ?? 'scripts'];
  return (
    <AlertDialog
      open={kind !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent className="sm:max-w-[440px]">
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle className="text-left text-lg font-semibold">
            {copy.title}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-left text-sm text-muted-foreground">
            {copy.body}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {copy.facts && (
          <dl className="flex flex-col gap-2 text-sm">
            {copy.facts.map(([term, text]) => (
              <div key={term} className="grid grid-cols-[88px_1fr] gap-x-3">
                <dt className="text-muted-foreground">{term}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        )}
        <AlertDialogFooter>
          {copy.destructive ? (
            <>
              <AlertDialogCancel>{copy.stay}</AlertDialogCancel>
              <Button variant="destructive" onClick={onClose}>
                {copy.go}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={onClose}>
                {copy.go}
              </Button>
              <Button autoFocus onClick={onClose}>
                {copy.stay}
              </Button>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const ICON_BUTTON =
  'flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none aria-expanded:bg-accent aria-expanded:text-foreground';

function Bar({
  hidden,
  setHidden,
  ask,
  sub,
  menuOpen,
}: {
  hidden: boolean;
  setHidden: (h: boolean) => void;
  ask: (d: DialogKind) => void;
  sub: string;
  menuOpen: boolean;
}) {
  if (hidden) {
    return (
      <button
        type="button"
        aria-label="Show the page bar"
        onClick={() => setHidden(false)}
        className="absolute top-0 right-3 z-20 flex h-6 items-center rounded-b-md border border-t-0 border-border bg-card px-2.5 text-muted-foreground shadow-card transition-colors duration-[120ms] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
      >
        <ChevronDown aria-hidden className="size-3.5" strokeWidth={1.75} />
      </button>
    );
  }
  const chips = [`v3`, marked ? 'Scripts off' : null, kept ? 'Kept' : 'Expires 11 Dec'].filter(
    (c): c is string => c !== null,
  );
  const shown = phone ? chips.filter((c) => c === 'Scripts off') : chips;
  return (
    <header className="relative z-20 flex h-9 shrink-0 items-center gap-2 border-b border-border bg-card pr-1 pl-2.5 text-[13px]">
      <span className="inline-flex shrink-0">
        <BotFace face={DEVBOT} state="idle" size={22} label="DevBot, idle" />
      </span>
      {!phone && <span className="shrink-0 font-medium">DevBot</span>}
      {!phone && (
        <span aria-hidden className="text-muted-foreground/60">
          ·
        </span>
      )}
      <span className="min-w-0 flex-1 truncate" title={TITLE}>
        {TITLE}
      </span>
      <span className="tabular flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        {shown.map((c, i) => (
          <span key={c} className="flex items-center gap-1.5">
            {i > 0 && (
              <span aria-hidden className="text-muted-foreground/60">
                ·
              </span>
            )}
            {c}
          </span>
        ))}
      </span>
      <DropdownMenu defaultOpen={menuOpen}>
        <DropdownMenuTrigger
          render={
            <button type="button" aria-label="Page actions" className={ICON_BUTTON}>
              <Ellipsis aria-hidden className="size-4" strokeWidth={1.75} />
            </button>
          }
        />
        <DropdownMenuContent align="end" sideOffset={4} className="w-64">
          <PageMenuItems
            where="bar"
            visibilityNow={visibility}
            isKept={kept}
            scriptsOff={marked}
            sub={sub}
            ask={ask}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        type="button"
        aria-label="Hide the page bar"
        onClick={() => setHidden(true)}
        className={ICON_BUTTON}
      >
        <ChevronUp aria-hidden className="size-4" strokeWidth={1.75} />
      </button>
    </header>
  );
}

function pageSrcDoc(): string {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:40px 32px;background:${v('--background')};color:${v('--foreground')};font:16px/1.55 system-ui,sans-serif}
    h1{font-size:28px;margin:0 0 4px} p{color:${v('--muted-foreground')};margin:0 0 24px}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;max-width:900px}
    .c{background:${v('--card')};border:1px solid ${v('--border')};border-radius:14px;padding:20px}
    .c b{display:block;font-size:18px;margin-bottom:4px} .c i{font-style:normal;color:${v('--muted-foreground')};font-size:14px}
    .n{font-size:32px;font-weight:600;margin:12px 0 0}
  </style><h1>Three laptops compared</h1><p>Prices checked on 11 Nov. Battery is the maker’s figure.</p>
  <div class="grid"><div class="c"><b>MacBook Air 13</b><i>M4, 16 GB</i><div class="n">£1,099</div></div>
  <div class="c"><b>ThinkPad X1 Carbon</b><i>Core Ultra 7, 32 GB</i><div class="n">£1,649</div></div>
  <div class="c"><b>Framework 13</b><i>Ryzen 7, 32 GB</i><div class="n">£1,379</div></div></div>`;
}

function PageShell({ children, initialState }: { children?: ReactNode; initialState: string }) {
  const [hidden, setHidden] = useState(initialState === 'hidden');
  const [dialog, setDialog] = useState<DialogKind | null>(firstDialog);
  const menuOpen = initialState === 'menu' || initialState === 'versions' || initialState === 'who';
  return (
    <div className="relative flex h-full flex-col bg-background text-foreground">
      <Bar
        hidden={hidden}
        setHidden={setHidden}
        ask={setDialog}
        sub={initialState}
        menuOpen={menuOpen && !dialog}
      />
      <div className="relative min-h-0 flex-1 overflow-auto">
        {children ?? (
          <iframe
            title={TITLE}
            sandbox=""
            srcDoc={pageSrcDoc()}
            className="block size-full border-0"
          />
        )}
      </div>
      <Ask kind={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}

function Reading() {
  return (
    <div className={cn('reading min-h-full', phone && 'phone')}>
      <article>
        <h1>Three laptops compared</h1>
        <p className="byline">DevBot · 12 Nov · 4 min read</p>
        <p>
          You asked for a laptop that lasts a working day, weighs under 1.5 kg and costs under
          £1,700. All three do. The difference is what you give up for it.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Laptop</th>
                <th>Price</th>
                <th>Weight</th>
                <th>Battery</th>
                <th>Ports</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>MacBook Air 13</td>
                <td>£1,099</td>
                <td>1.24 kg</td>
                <td>18 h</td>
                <td>2 USB-C</td>
              </tr>
              <tr>
                <td>ThinkPad X1 Carbon</td>
                <td>£1,649</td>
                <td>1.12 kg</td>
                <td>15 h</td>
                <td>2 USB-C, 2 USB-A, HDMI</td>
              </tr>
              <tr>
                <td>Framework 13</td>
                <td>£1,379</td>
                <td>1.30 kg</td>
                <td>12 h</td>
                <td>4 swappable</td>
              </tr>
            </tbody>
          </table>
        </div>
        <h2>The short version</h2>
        <p>
          Buy the <strong>MacBook Air</strong> if the battery and the price matter most. Buy the{' '}
          <strong>ThinkPad</strong> if you plug in a projector or a drive every week. The{' '}
          <strong>Framework</strong> is the one to keep for six years, because you can replace the
          part that breaks.
        </p>
        <blockquote>
          <p>
            If you only read one line: the Air wins on cost per hour of battery, and the Framework
            wins on cost per year.
          </p>
        </blockquote>
        <h2>What each one costs you</h2>
        <h3>MacBook Air</h3>
        <ul>
          <li>Two ports, and one is used for charging.</li>
          <li>The memory cannot be upgraded later, so buy 16 GB now.</li>
        </ul>
        <h3>ThinkPad X1 Carbon</h3>
        <ul>
          <li>The dearest of the three, and £250 more once you add the dock.</li>
          <li>Best keyboard of the three in every review I read.</li>
        </ul>
        <h3>Framework 13</h3>
        <p>
          The shortest battery life. Set <code>power-profile</code> to balanced and it reaches about
          10 hours of mixed work.
        </p>
        <hr />
        <p className="sources">
          Sources: <a href="https://www.notebookcheck.net/">Notebookcheck, MacBook Air review</a>,{' '}
          <a href="https://psref.lenovo.com/">Lenovo specifications</a>,{' '}
          <a href="https://frame.work/">Framework repairability notes</a>. Links open through the
          bar, with the full address shown first.
        </p>
      </article>
    </div>
  );
}

function Sidebar() {
  return (
    <aside
      aria-label="Bots"
      className="comp-sidebar flex h-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
    >
      <div className="flex h-14 shrink-0 items-center gap-1 px-3">
        <span className="flex h-9 min-w-0 flex-1 items-center gap-2 pl-2.5 text-base text-muted-foreground">
          <Search aria-hidden className="size-4" strokeWidth={1.75} />
          <span className="flex-1">Search</span>
          <span aria-hidden className="text-xs">
            ⌘K
          </span>
        </span>
        <span className="flex size-9 items-center justify-center text-muted-foreground">
          <SquarePen className="size-4" strokeWidth={1.75} />
        </span>
      </div>
      <div className="px-3 pt-1">
        {OTHERS.map((bot) => (
          <div
            key={bot.name}
            className={cn(
              'flex h-[52px] items-center gap-3 rounded-[10px] px-2.5',
              bot.name === 'DevBot' && 'bg-sidebar-accent',
            )}
          >
            <BotFace face={bot.face} state="idle" size={32} label={bot.name} />
            <span className="truncate text-base font-medium">{bot.name}</span>
          </div>
        ))}
      </div>
    </aside>
  );
}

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
function Reply({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-3 pt-3">
      <span className="inline-flex w-5 shrink-0 pt-0.5">
        <BotFace face={DEVBOT} state="idle" size={20} label="DevBot" />
      </span>
      <div className="min-w-0 flex-1 text-body">{children}</div>
    </div>
  );
}

function PageRow({ title, gone }: { title: string; gone?: string }) {
  const body = (
    <>
      <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
      <span
        className={cn('min-w-0 truncate text-base font-medium', gone && 'text-muted-foreground')}
      >
        {title}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {gone ? `Page · ${gone}` : 'Page'}
      </span>
      {!gone && (
        <span className="ml-auto flex shrink-0 items-center gap-1 text-sm text-foreground">
          Open
          <ArrowUpRight aria-hidden className="size-3.5" strokeWidth={1.75} />
        </span>
      )}
    </>
  );
  const base = 'mt-2 flex h-11 items-center gap-2.5 rounded-[10px] border border-border px-3';
  if (gone) return <div className={base}>{body}</div>;
  return (
    <a
      href={previewPage()}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        base,
        'transition-colors duration-[120ms] hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
      )}
    >
      {body}
    </a>
  );
}

function ChatHeader() {
  return (
    <header
      className={cn(
        'absolute inset-x-0 top-0 z-20 flex items-center justify-center px-3',
        phone ? 'h-16 border-b border-border bg-background' : 'h-16',
      )}
    >
      {phone && (
        <span className="absolute left-2 flex size-9 items-center justify-center text-muted-foreground">
          <ChevronLeft className="size-5" strokeWidth={1.75} />
        </span>
      )}
      <div className="flex h-10 items-center rounded-full border border-border bg-card/95 pl-1.5 pr-3 shadow-float">
        <span className="flex items-center gap-2 pr-2">
          <BotFace face={DEVBOT} state="idle" size={28} label="DevBot, idle" />
          <span className="text-base font-medium">DevBot</span>
        </span>
        <span aria-hidden className="text-muted-foreground/60">
          ·
        </span>
        <span className="pl-2 text-base text-muted-foreground">Laptop research</span>
      </div>
    </header>
  );
}

function Chat({ children }: { children: ReactNode }) {
  return (
    <div className="relative h-full min-w-0 flex-1" style={accent}>
      <ChatHeader />
      <div
        className={cn(
          'scroll-quiet absolute inset-0 overflow-y-auto pb-28',
          phone ? 'pt-20' : 'pt-16',
        )}
      >
        <div className="mx-auto flex w-full max-w-[720px] flex-col px-4 sm:px-6">{children}</div>
      </div>
      <div className="absolute inset-x-0 bottom-0 z-10 px-4 pb-4 sm:px-6">
        <div className="mx-auto flex h-14 max-w-[720px] items-center rounded-[28px] border border-border bg-card px-5 text-base text-muted-foreground shadow-float">
          Message DevBot
        </div>
      </div>
    </div>
  );
}

function RowComp() {
  return (
    <Chat>
      <Bubble>Earlier: put the school run timetable on a page.</Bubble>
      <Reply>
        <p>Done. It has the morning and afternoon runs for each child.</p>
        <PageRow title="School run timetable" gone="expired 5 Nov" />
        <PageRow title="Old bank letters index" gone="deleted" />
      </Reply>
      <Bubble>
        Compare the MacBook Air, the ThinkPad X1 Carbon and the Framework 13, and make it a page.
      </Bubble>
      <Reply>
        <p>
          Done. All three clear your battery and weight limits. The page has the table and what each
          one costs you.
        </p>
        <PageRow title={TITLE} />
      </Reply>
    </Chat>
  );
}

function CardComp() {
  const done = state === 'done';
  return (
    <Chat>
      <Bubble>Compare the MacBook Air, the ThinkPad X1 Carbon and the Framework 13.</Bubble>
      <Reply>
        <p>Here is the comparison.</p>
      </Reply>
      <div className="flex gap-3 pt-2">
        <div className="w-5 shrink-0" />
        <figure
          className="m-0 min-w-0 flex-1 overflow-hidden rounded-[14px] border border-border bg-card shadow-card"
          aria-label={TITLE}
        >
          <figcaption className="flex h-10 items-center gap-1 border-b border-border pr-1.5 pl-3.5">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{TITLE}</span>
            <span className={ICON_BUTTON}>
              <Maximize2 aria-hidden className="size-3.5" strokeWidth={1.75} />
            </span>
            <DropdownMenu defaultOpen={state === 'menu'}>
              <DropdownMenuTrigger
                render={
                  <button type="button" aria-label="Card actions" className={ICON_BUTTON}>
                    <Ellipsis aria-hidden className="size-4" strokeWidth={1.75} />
                  </button>
                }
              />
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem className={ITEM}>
                  <Code aria-hidden strokeWidth={1.75} />
                  View source
                </DropdownMenuItem>
                <DropdownMenuItem className={ITEM}>
                  <Copy aria-hidden strokeWidth={1.75} />
                  Copy HTML
                </DropdownMenuItem>
                <DropdownMenuItem className={ITEM}>
                  <FilePlus2 aria-hidden strokeWidth={1.75} />
                  Save to Library
                </DropdownMenuItem>
                <DropdownMenuItem className={ITEM}>
                  <PanelsTopLeft aria-hidden strokeWidth={1.75} />
                  Make a page
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </figcaption>
          <div className="grid gap-3 p-4 sm:grid-cols-3">
            {[
              ['MacBook Air 13', 'M4, 16 GB', '£1,099'],
              ['ThinkPad X1 Carbon', 'Core Ultra 7, 32 GB', '£1,649'],
              ['Framework 13', 'Ryzen 7, 32 GB', '£1,379'],
            ].map(([n, s, p]) => (
              <div key={n} className="rounded-[10px] border border-border p-3">
                <div className="text-sm font-medium">{n}</div>
                <div className="text-xs text-muted-foreground">{s}</div>
                <div className="tabular mt-2 text-lg font-semibold">{p}</div>
              </div>
            ))}
          </div>
        </figure>
      </div>
      {done && (
        <Reply>
          <p>Made a page from the card.</p>
          <PageRow title={TITLE} />
        </Reply>
      )}
    </Chat>
  );
}

type LibraryPage = { title: string; line: string; age: string; gone?: boolean };
const PAGES: LibraryPage[] = [
  { title: TITLE, line: 'This network · Expires in 3 days', age: '2h' },
  { title: 'Westbridge council tax, explained', line: 'Only you · Kept', age: '2d' },
  { title: 'School run timetable', line: 'Household · Expires 4 Dec', age: '5d' },
  { title: 'Old bank letters index', line: 'Expired 5 Nov', age: '7d', gone: true },
];

function PageRowMenu({ title, open }: { title: string; open: boolean }) {
  return (
    <DropdownMenu defaultOpen={open}>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={`More for ${title}`}
            className="flex size-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:bg-accent"
          >
            <MoreHorizontal className="size-4" strokeWidth={1.75} />
          </button>
        }
      />
      <DropdownMenuContent align="end" className="w-60">
        <PageMenuItems
          where="library"
          openHref={title === TITLE ? previewPage() : undefined}
          visibilityNow="network"
          isKept={false}
          scriptsOff={false}
          sub=""
          ask={() => undefined}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LibraryPageTitle({ page }: { page: LibraryPage }) {
  const className = 'flex min-w-0 flex-1 flex-col';
  const content = (
    <>
      <span className={cn('truncate text-base', page.gone && 'text-muted-foreground')}>
        {page.title}
      </span>
      <span className="truncate text-xs text-muted-foreground">{page.line}</span>
    </>
  );
  if (page.title !== TITLE) return <span className={className}>{content}</span>;
  return (
    <a
      href={previewPage()}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(className, 'outline-none focus-visible:underline')}
    >
      {content}
    </a>
  );
}

function LibraryTab() {
  return (
    <div className="flex flex-col gap-6">
      <Section title="Pages">
        <PanelGroup>
          {PAGES.map((p, i) => (
            <div
              key={p.title}
              className="group flex h-14 items-center gap-3 px-3.5 transition-colors duration-[120ms] hover:bg-accent/60"
            >
              <FileText
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
              />
              <LibraryPageTitle page={p} />
              <span className="tabular shrink-0 text-xs text-muted-foreground">{p.age}</span>
              {p.gone ? (
                <span className="size-7 shrink-0" />
              ) : (
                <PageRowMenu title={p.title} open={state === 'menu' && i === 0} />
              )}
            </div>
          ))}
        </PanelGroup>
      </Section>
      <Section title="Today">
        <PanelGroup>
          {[
            ['laptop-comparison.csv', '4 KB · Laptop research'],
            ['x1-carbon-spec.pdf', '212 KB · Laptop research'],
          ].map(([n, l]) => (
            <div key={n} className="flex h-12 items-center gap-3 px-3.5">
              <FileText
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-base">{n}</span>
                <span className="truncate text-xs text-muted-foreground">{l}</span>
              </span>
              <span className="tabular shrink-0 text-xs text-muted-foreground">3h</span>
            </div>
          ))}
        </PanelGroup>
      </Section>
    </div>
  );
}

function Panel({ sheet }: { sheet?: boolean }) {
  return (
    <div
      className={cn(
        'flex flex-col bg-background',
        sheet
          ? 'h-full rounded-t-[20px] border-t border-border'
          : 'comp-panel h-full border-l border-border',
      )}
    >
      <div className="relative flex shrink-0 flex-col items-center gap-1 px-4 pt-6 pb-3">
        {sheet && (
          <span aria-hidden className="absolute top-2 h-1 w-9 rounded-full bg-foreground/15" />
        )}
        <span className="absolute top-3 right-3 flex size-8 items-center justify-center text-muted-foreground">
          <X className="size-4" strokeWidth={1.75} />
        </span>
        <BotFace face={DEVBOT} state="idle" size={sheet ? 72 : 96} label="DevBot, idle" />
        <p className="text-lg font-semibold">DevBot</p>
        <p className="text-sm text-muted-foreground">Idle</p>
      </div>
      <div
        className="mx-auto mb-2 flex flex-wrap justify-center gap-1 px-2"
        role="tablist"
        aria-label="Bot panel"
      >
        {['Details', 'Memory', 'Work', 'Library', 'Computer', 'Trust'].map((t) => (
          <span
            key={t}
            role="tab"
            aria-selected={t === 'Library'}
            className={cn(
              'flex h-7 items-center rounded-full px-3 text-sm text-muted-foreground',
              t === 'Library' && 'bg-accent text-foreground',
            )}
          >
            {t}
          </span>
        ))}
      </div>
      <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-8 text-base">
        <LibraryTab />
      </div>
    </div>
  );
}

function LibraryComp() {
  if (phone) {
    return (
      <div className="relative h-full">
        <Chat>
          <Bubble>Compare three laptops and make it a page.</Bubble>
          <Reply>
            <PageRow title={TITLE} />
          </Reply>
        </Chat>
        <div className="absolute inset-0 z-30 bg-[var(--scrim)]" />
        <div className="absolute inset-x-0 bottom-0 z-40 h-[90%]">
          <Panel sheet />
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full">
      <Sidebar />
      <Chat>
        <Bubble>Compare three laptops and make it a page.</Bubble>
        <Reply>
          <p>Done. The page has the table and what each one costs you.</p>
          <PageRow title={TITLE} />
        </Reply>
      </Chat>
      <Panel />
    </div>
  );
}

const SECTIONS = [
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

function ToolsPage() {
  const [days, setDays] = useState<'7' | '30' | '90'>('30');
  return (
    <div className="flex flex-col gap-6">
      <SettingsGroup title="Pages">
        <SettingsRow
          label="Keep pages for"
          help="A page a bot makes is removed this long after its newest version. Keep on a page stops that."
        >
          <QuietSelect
            label="Keep pages for"
            value={days}
            onChange={setDays}
            options={[
              { value: '7', label: '7 days' },
              { value: '30', label: '30 days' },
              { value: '90', label: '90 days' },
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="Tools">
        <LinkRow
          label="Web search"
          help="Brave, with a daily cap"
          value="On"
          onClick={() => undefined}
        />
        <LinkRow label="Voice" value="Browser voice" onClick={() => undefined} />
        <LinkRow label="Home Assistant" value="Not set up" onClick={() => undefined} />
      </SettingsGroup>
    </div>
  );
}

function SettingsComp() {
  if (phone) {
    return (
      <div className="flex h-full flex-col bg-popover">
        <div className="flex h-14 shrink-0 items-center gap-1 border-b border-border px-2">
          <span className="flex size-10 items-center justify-center text-muted-foreground">
            <ChevronLeft className="size-5" strokeWidth={1.75} />
          </span>
          <h2 className="text-base font-semibold">Tools</h2>
        </div>
        <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto p-4">
          <ToolsPage />
        </div>
      </div>
    );
  }
  return (
    <div className="relative flex h-full items-center justify-center bg-[var(--scrim)]">
      <div className="flex h-[640px] w-[880px] overflow-hidden rounded-xl bg-popover text-popover-foreground ring-1 ring-foreground/10">
        <nav
          aria-label="Settings sections"
          className="flex w-[216px] shrink-0 flex-col gap-0.5 border-r border-border p-3"
        >
          <h2 className="px-2.5 pt-1 pb-3 text-xl font-semibold">Settings</h2>
          {SECTIONS.map((s) => (
            <span
              key={s}
              aria-current={s === 'Tools'}
              className={cn(
                'flex h-8 items-center rounded-[8px] px-2.5 text-base text-muted-foreground',
                s === 'Tools' && 'bg-accent text-foreground',
              )}
            >
              {s}
            </span>
          ))}
        </nav>
        <div className="scroll-quiet min-w-0 flex-1 overflow-y-auto px-8 pb-8">
          <h2 className="flex h-14 items-center text-xl font-semibold">Tools</h2>
          <ToolsPage />
        </div>
      </div>
    </div>
  );
}

function Screen() {
  switch (comp) {
    case 'bar':
      return <PageShell initialState={state} />;
    case 'dialog':
      return <PageShell initialState="visible" />;
    case 'markdown':
      return (
        <PageShell initialState={state}>
          <Reading />
        </PageShell>
      );
    case 'library':
      return <LibraryComp />;
    case 'card':
      return phone ? (
        <CardComp />
      ) : (
        <div className="flex h-full">
          <Sidebar />
          <CardComp />
        </div>
      );
    case 'settings':
      return <SettingsComp />;
    default:
      return phone ? (
        <RowComp />
      ) : (
        <div className="flex h-full">
          <Sidebar />
          <RowComp />
        </div>
      );
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div
      data-artboard
      className={cn(
        'relative overflow-hidden bg-background text-foreground',
        phone ? 'comp-phone' : 'comp-desktop',
      )}
    >
      <Screen />
    </div>
  </StrictMode>,
);
