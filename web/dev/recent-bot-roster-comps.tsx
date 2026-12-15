import '../src/lib/zod-config';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BotAttentionDot, type BotAttentionKind } from '../src/components/BotAttentionDot';
import { TooltipProvider } from '../src/components/ui/tooltip';
import { Ellipsis, Pin, PinOff } from 'lucide-react';
import { BotFace } from '../src/faces/BotFace';
import { seededFace } from '../src/faces/face-spec';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../src/components/ui/dropdown-menu';
import '../src/index.css';

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle('dark', params.get('theme') !== 'light');
document.documentElement.classList.toggle('reduce-motion', params.get('reduce') === '1');

type Row = {
  id: string;
  name: string;
  text: string;
  time: number;
  stamp: string;
  pin: number | null;
  unread: boolean;
  pending: number;
  signal: BotAttentionKind | null;
};
const initial: Row[] = [
  {
    id: 'butler',
    signal: null,
    name: 'ButlerBot',
    text: 'Your table is ready for Friday.',
    time: 10,
    stamp: '09:30',
    pin: 1,
    unread: false,
    pending: 0,
  },
  {
    id: 'family',
    signal: 'reply',
    name: 'FamilyBot',
    text: 'The weekend plan is ready.',
    time: 8,
    stamp: 'Yesterday',
    pin: 2,
    unread: true,
    pending: 0,
  },
  {
    id: 'budget',
    signal: 'input',
    name: 'BudgetBot',
    text: 'Which account should I use?',
    time: 12,
    stamp: '09:42',
    pin: null,
    unread: true,
    pending: 1,
  },
  {
    id: 'dev',
    signal: 'approval',
    name: 'DevBot',
    text: 'The change is ready for review.',
    time: 2,
    stamp: 'Mon',
    pin: null,
    unread: false,
    pending: 1,
  },
  {
    id: 'garden',
    signal: 'failure',
    name: 'GardenBot',
    text: 'I could not check the weather.',
    time: 7,
    stamp: 'Yesterday',
    pin: null,
    unread: false,
    pending: 0,
  },
];
const sorted = (rows: Row[]) =>
  [...rows].sort((a, b) =>
    a.pin !== null && b.pin !== null
      ? a.pin - b.pin
      : a.pin !== null
        ? -1
        : b.pin !== null
          ? 1
          : b.time - a.time || a.id.localeCompare(b.id),
  );
const action =
  'min-h-11 rounded-[8px] border border-border bg-card px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring';

function Prototype() {
  const [rows, setRows] = useState(initial);
  const [focused, setFocused] = useState<string | null>(null);
  const [selected, setSelected] = useState('butler');
  const [note, setNote] = useState('Pins stay above recent conversations.');
  const [held, setHeld] = useState<string[] | null>(null);
  const order = held ? held.map((id) => rows.find((row) => row.id === id)!) : sorted(rows);
  function pin(row: Row) {
    setRows((before) =>
      before.map((item) =>
        item.id === row.id
          ? {
              ...item,
              pin:
                item.pin === null ? Math.max(0, ...before.map((item) => item.pin ?? 0)) + 1 : null,
            }
          : item,
      ),
    );
    setNote(
      row.pin === null
        ? `${row.name} stays at the top.`
        : `${row.name} returns to its message position.`,
    );
  }
  return (
    <main className="mx-auto max-w-[900px] px-4 py-8 text-foreground">
      <p className="mb-5 text-sm text-muted-foreground">
        Design prototype. The controls change sample data only.
      </p>
      <div className="grid items-start gap-6 md:grid-cols-[320px_1fr]">
        <aside className="rounded-[10px] border border-border bg-sidebar p-3" aria-label="Bots">
          <div className="flex h-10 items-center justify-between px-2.5 text-base font-medium">
            <span>Bots</span>
            <span className="text-xs font-normal text-muted-foreground">Needs you · 3</span>
          </div>
          {(['Pinned', 'Recent'] as const).map((section) => (
            <section key={section}>
              <h2 className="px-2.5 pb-1 pt-4 text-xs font-medium text-muted-foreground">
                {section}
              </h2>
              {order
                .filter((row) => (row.pin !== null) === (section === 'Pinned'))
                .map((row) => (
                  <div
                    key={row.id}
                    className={`group relative my-0.5 flex h-[52px] items-center rounded-[10px] ${selected === row.id ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent/60'}`}
                  >
                    <button
                      type="button"
                      data-prototype-bot={row.id}
                      onClick={() => setSelected(row.id)}
                      onFocus={(event) =>
                        setFocused(event.currentTarget.matches(':focus-visible') ? row.id : null)
                      }
                      onBlur={() => setFocused(null)}
                      aria-current={selected === row.id ? 'page' : undefined}
                      className="flex min-w-0 flex-1 items-center gap-3 py-1 pl-5 pr-1 text-left focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <BotAttentionDot kind={row.signal} focused={focused === row.id} />
                      <BotFace
                        face={seededFace(row.id)}
                        state={row.pending ? 'needs-you' : 'idle'}
                        size={32}
                        paused
                      />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex items-center gap-1">
                          <span
                            className={`truncate text-base ${row.unread ? 'font-semibold' : 'font-medium'}`}
                          >
                            {row.name}
                          </span>
                          {row.pin !== null && (
                            <Pin
                              aria-label="Pinned"
                              className="size-3 shrink-0 text-muted-foreground"
                            />
                          )}
                          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                            {row.stamp}
                          </span>
                        </span>
                        <span className="truncate text-sm text-muted-foreground">{row.text}</span>
                      </span>
                    </button>
                    <DropdownMenu
                      onOpenChange={(open) => setHeld(open ? order.map((row) => row.id) : null)}
                    >
                      <DropdownMenuTrigger
                        aria-label={`More for ${row.name}`}
                        className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-open:opacity-100 [@media(hover:none)]:opacity-100 hover:text-foreground"
                      >
                        <Ellipsis className="size-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => pin(row)}>
                          {row.pin === null ? <Pin /> : <PinOff />}
                          {row.pin === null ? 'Pin to top' : 'Unpin'}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                ))}
            </section>
          ))}
        </aside>
        <div className="space-y-4">
          <p className="text-base font-medium">
            {rows.find((row) => row.id === selected)?.name} stays open
          </p>
          <p className="text-sm text-muted-foreground">
            The draft and reading position stay with this bot when another reply arrives.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              className={action}
              onClick={() => {
                setRows((before) =>
                  before.map((row) =>
                    row.id === 'dev'
                      ? {
                          ...row,
                          time: Date.now(),
                          stamp: 'Now',
                          text: 'The release is ready to review.',
                          unread: true,
                          signal: 'reply',
                          pending: 0,
                        }
                      : row,
                  ),
                );
                setNote('DevBot rises below the pins. Selection stays put.');
              }}
            >
              New reply from DevBot
            </button>
            <button
              type="button"
              className={action}
              onClick={() => {
                setRows((before) =>
                  before.map((row) =>
                    row.id === 'dev' ? { ...row, unread: false, signal: null } : row,
                  ),
                );
                setNote('Reading clears the mark and keeps the order.');
              }}
            >
              Read DevBot's reply
            </button>
            <button
              type="button"
              className={action}
              onClick={() => {
                setRows(initial);
                setSelected('butler');
                setNote('Pins stay above recent conversations.');
              }}
            >
              Reset sample
            </button>
            <a
              className={action}
              href={`?theme=${params.get('theme') === 'light' ? 'dark' : 'light'}`}
            >
              Switch theme
            </a>
          </div>
          <p role="status" className="text-sm text-muted-foreground">
            {note}
          </p>
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <TooltipProvider>
    <Prototype />
  </TooltipProvider>,
);
