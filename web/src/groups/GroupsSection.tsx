import { useState } from 'react';
import { Archive, ChevronRight, Pin } from 'lucide-react';
import { cn, unbrokenCount } from '@/lib';
import { useWorkspace } from '@/workspace-context';
import { age, openGroups, tidiedGroups, groupTitle } from '@/data';
import { GroupFaces } from './GroupFaces';
import { BOT_ATTENTION_LABELS, BotAttentionDot, RailTip, railButton } from '@/components';

export function GroupsSection({ rail = false }: { rail?: boolean }) {
  const { state, groupId, openGroup } = useWorkspace();
  const [tidiedOpen, setTidiedOpen] = useState(false);
  const closed = tidiedGroups(state);
  const open = [...openGroups(state), ...closed.filter((group) => group.roster?.waiting)],
    tidied = closed.filter((group) => !group.roster?.waiting);
  if (!open.length && !tidied.length) return null;
  const botName = (id: string) => state.bots.find((bot) => bot.id === id)?.name ?? 'A bot';
  if (rail)
    return (
      open.length > 0 && (
        <li className="list-none" aria-label="Groups">
          <hr aria-hidden className="mx-auto my-1.5 w-6 border-sidebar-border" />
          <ul aria-label="Groups" className="flex flex-col items-center">
            {open.map((group) => {
              const selected = group.id === groupId;
              const title = groupTitle(group, botName);
              const signal = group.roster?.signal ?? null;
              const words =
                group.roster?.waiting?.label ?? (signal ? BOT_ATTENTION_LABELS[signal] : null);
              return (
                <li key={group.id} className="relative flex w-full justify-center py-0.5">
                  {selected && (
                    <span
                      aria-hidden
                      className="absolute top-[10px] -left-2.5 h-[28px] w-[3px] rounded-r-full bg-foreground/70"
                    />
                  )}
                  <RailTip label={words ? `${title} · ${words}` : title}>
                    <button
                      type="button"
                      data-chat-row
                      onClick={() => openGroup(group.id)}
                      aria-current={selected ? 'page' : undefined}
                      aria-label={[
                        title,
                        group.roster?.waiting?.label,
                        group.unread > 0 && `${group.unread} unread`,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                      className={cn(
                        railButton,
                        'size-11',
                        selected ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent/60',
                      )}
                    >
                      <GroupFaces bots={group.bots} size={32} />
                      {signal && (
                        <span
                          aria-hidden
                          data-kind={signal}
                          className="bot-attention-dot absolute top-1 right-1 size-2.5 rounded-full ring-2 ring-sidebar"
                        />
                      )}
                    </button>
                  </RailTip>
                </li>
              );
            })}
          </ul>
        </li>
      )
    );
  return (
    <li className="list-none" aria-label="Groups">
      <h2 className="flex h-8 items-end px-2.5 pt-3 pb-1.5 text-xs font-medium text-muted-foreground">
        Groups
      </h2>
      <ul aria-label="Groups" className="flex flex-col">
        {open.map((group) => {
          const selected = group.id === groupId;
          const title = groupTitle(group, botName);
          const waiting = group.roster?.waiting ?? null;
          const signal = group.roster?.signal ?? null;
          const preview = waiting?.label ?? (group.preview || 'No messages yet');
          return (
            <li key={group.id} className="relative">
              {selected && (
                <span
                  aria-hidden
                  className="absolute top-3 -left-3 h-[28px] w-[3px] rounded-r-full bg-foreground/70"
                />
              )}
              <button
                type="button"
                data-chat-row
                onClick={() => openGroup(group.id)}
                aria-current={selected ? 'page' : undefined}
                className={cn(
                  'flex min-h-[52px] w-full items-center gap-3 rounded-[10px] py-1 pl-5 pr-2.5 text-left transition-colors duration-[120ms] ease-[var(--ease-quiet)]',
                  selected ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent/60',
                )}
              >
                <BotAttentionDot kind={signal} named />
                <GroupFaces bots={group.bots} size={32} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={cn(
                        'truncate text-base',
                        group.unread > 0 ? 'font-semibold' : 'font-medium',
                      )}
                    >
                      {title}
                    </span>
                    {group.persistent && (
                      <Pin
                        role="img"
                        aria-label="Kept"
                        className="size-3 shrink-0 text-muted-foreground"
                        strokeWidth={2}
                      />
                    )}
                  </span>
                  <span
                    title={preview}
                    className={cn(
                      'text-sm',
                      waiting ? 'line-clamp-2' : 'truncate',
                      waiting
                        ? signal === 'failure'
                          ? 'text-destructive'
                          : 'font-medium text-foreground'
                        : group.unread
                          ? 'text-foreground'
                          : 'text-muted-foreground',
                    )}
                  >
                    {unbrokenCount(preview)}
                  </span>
                </span>
                {group.unread > 0 && <span className="sr-only">, {group.unread} unread</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {tidied.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={tidiedOpen}
            onClick={() => setTidiedOpen(!tidiedOpen)}
            className="flex h-8 w-full items-center gap-3 rounded-[8px] pr-2 pl-2.5 text-left text-xs text-muted-foreground transition-colors duration-[120ms] hover:bg-sidebar-accent/60 hover:text-foreground"
          >
            <span aria-hidden className="flex w-8 shrink-0 justify-center">
              <Archive className="size-3.5" strokeWidth={1.75} />
            </span>
            <span className="flex-1">Tidied groups ({tidied.length})</span>
            <ChevronRight
              aria-hidden
              className={cn(
                'size-3.5 transition-transform duration-[120ms]',
                tidiedOpen && 'rotate-90',
              )}
              strokeWidth={1.75}
            />
          </button>
          {tidiedOpen && (
            <ul aria-label="Tidied groups" className="flex flex-col gap-px pb-2">
              {tidied.map((group) => (
                <li key={group.id}>
                  <button
                    type="button"
                    onClick={() => openGroup(group.id)}
                    aria-current={group.id === groupId ? 'page' : undefined}
                    className="flex h-8 w-full items-center gap-3 rounded-[8px] pr-2 pl-2.5 text-left text-sm text-muted-foreground transition-colors duration-[120ms] hover:bg-sidebar-accent/60 hover:text-foreground"
                  >
                    <span aria-hidden className="w-8 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{groupTitle(group, botName)}</span>
                    <span className="tabular text-xs">{age(group.archivedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}
