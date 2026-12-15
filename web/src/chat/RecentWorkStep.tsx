import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn, keyed } from '@/lib';
import type { RecentWork } from '@/data';
import { recentWorkLabel } from './recent-work';

const opened = new Set<string>();
const localDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

function day(at: number | null, zone: string | null): string | null {
  if (at === null) return null;
  if (!zone) return localDay.format(at);
  try {
    return new Intl.DateTimeFormat(undefined, {
      day: 'numeric',
      month: 'short',
      timeZone: zone,
    }).format(at);
  } catch {
    return localDay.format(at);
  }
}

export function RecentWorkStep({
  id,
  brief,
  zone,
}: {
  id: string;
  brief: RecentWork;
  zone: string | null;
}) {
  const [open, setOpen] = useState(() => opened.has(id));
  const toggle = () => {
    if (open) opened.delete(id);
    else opened.add(id);
    setOpen(!open);
  };
  return (
    <div className="flex gap-3 pt-3" data-recent-work>
      <div className="w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="flex h-7 max-w-full items-center gap-1.5 rounded-md text-sm text-muted-foreground transition-colors duration-[120ms] hover:text-foreground"
        >
          <ChevronRight
            aria-hidden
            className={cn(
              'size-3.5 shrink-0 transition-transform duration-[120ms]',
              open && 'rotate-90',
            )}
            strokeWidth={1.75}
          />
          <span className="truncate">{recentWorkLabel(brief)}</span>
        </button>
        {open && (
          <div className="mt-1 ml-[7px] border-l border-border pl-4 text-sm">
            <ol className="space-y-2.5 py-1">
              {keyed(brief.conversations, (c) => c.chatId).map(({ key, item: c }) => (
                <li key={key}>
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="min-w-0 truncate font-medium text-foreground/90">
                      {c.title}
                    </span>
                    {day(c.date, zone) && (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {day(c.date, zone)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-muted-foreground">{c.recap}</p>
                </li>
              ))}
            </ol>
            {brief.memories.length > 0 && (
              <div className="pt-2 pb-1">
                <p className="text-xs font-medium text-muted-foreground">From its notes</p>
                <ul className="mt-1 space-y-1.5">
                  {keyed(brief.memories, (m) => JSON.stringify([m.title, m.text])).map(
                    ({ key, item: m }) => (
                      <li key={key} className="text-muted-foreground">
                        <span className="text-foreground/90">{m.title}</span>: {m.text}
                      </li>
                    ),
                  )}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
