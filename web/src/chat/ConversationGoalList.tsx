import { useState } from 'react';
import { Check, ChevronRight, Circle, CircleDashed, CircleMinus, Pause, X } from 'lucide-react';
import { cn } from '@/lib';
import type { ConversationGoals } from '@/data';
import { goalsLabel } from './conversation-goals';

type Item = ConversationGoals['items'][number];

const opened = new Set<string>();

function itemView(item: Item, goals: ConversationGoals) {
  if (item.status === 'done') return { Icon: Check, word: 'Done' };
  if (item.status === 'cancelled') return { Icon: X, word: 'Cancelled' };
  if (goals.ended && !goals.paused) return { Icon: CircleMinus, word: 'Not finished' };
  if (item.status === 'in_progress')
    return goals.paused
      ? { Icon: Pause, word: 'Paused' }
      : { Icon: CircleDashed, word: 'In progress' };
  return { Icon: Circle, word: 'Pending' };
}

function Items({ goals }: { goals: ConversationGoals }) {
  return (
    <ol className="space-y-1.5">
      {goals.items.map((item) => {
        const { Icon, word } = itemView(item, goals);
        const closed = item.status === 'done' || item.status === 'cancelled';
        return (
          <li key={item.text} className="flex items-start gap-2">
            <Icon
              aria-hidden
              className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
            />
            <span className="sr-only">{word}: </span>
            <span className="min-w-0 break-words">
              <span
                className={cn(
                  closed || goals.ended ? 'text-muted-foreground' : 'text-foreground/90',
                  closed && 'line-through',
                )}
              >
                {item.text}
              </span>
              {item.status === 'cancelled' && item.reason && (
                <span className="text-muted-foreground"> · {item.reason}</span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function ConversationGoalList({
  chatId,
  goals,
}: {
  chatId: string;
  goals: ConversationGoals;
}) {
  const [open, setOpen] = useState(() => opened.has(chatId));
  const label = goalsLabel(goals);
  if (!goals.ended) {
    return (
      <section
        aria-label="Conversation checklist"
        className="flex gap-3 pt-3"
        data-conversation-goals
      >
        <div className="w-5 shrink-0" />
        <div className="min-w-0 flex-1 text-sm">
          <p className="text-muted-foreground">{label}</p>
          <div className="mt-2">
            <Items goals={goals} />
          </div>
        </div>
      </section>
    );
  }
  const toggle = () => {
    if (open) opened.delete(chatId);
    else opened.add(chatId);
    setOpen(!open);
  };
  return (
    <section
      aria-label="Conversation checklist"
      className="flex gap-3 pt-3"
      data-conversation-goals
      data-ended
    >
      <div className="w-5 shrink-0" />
      <div className="min-w-0 flex-1 text-sm">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="flex h-7 max-w-full items-center gap-1.5 rounded-md text-muted-foreground transition-colors duration-[120ms] hover:text-foreground"
        >
          <ChevronRight
            aria-hidden
            className={cn(
              'size-3.5 shrink-0 transition-transform duration-[120ms]',
              open && 'rotate-90',
            )}
            strokeWidth={1.75}
          />
          <span className="truncate">{label}</span>
        </button>
        {open && (
          <div className="mt-1 ml-[7px] border-l border-border py-1 pl-4">
            <Items goals={goals} />
          </div>
        )}
      </div>
    </section>
  );
}
