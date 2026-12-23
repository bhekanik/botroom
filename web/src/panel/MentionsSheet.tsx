import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { cn, keyed, useOnChange } from '@/lib';
import type { Bot } from '@/data';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components';
import { useWorkspace } from '@/workspace-context';
import { applyMentions, findMentions, markName, undoMentions, type Mention } from './name-api';
import { Group, PanelSheet, Problem } from '@/forms';
import { useBusyAction as useAction } from '@/forms';
import { Card } from '@/components/ui/card';

const key = (m: Pick<Mention, 'kind' | 'id'>) => `${m.kind}:${m.id}`;

export function MentionsSheet({
  bot,
  formerName,
  initial,
  open,
  onOpenChange,
  onApplied,
}: {
  bot: Bot;
  formerName: string;
  initial: Mention[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApplied: (remaining: Mention[]) => void;
}) {
  const { refresh } = useWorkspace();
  const toast = useToast();
  const apply = useAction();
  const query = useQuery({
    queryKey: ['bot-mentions', bot.id, formerName],
    queryFn: ({ signal }) => findMentions(bot.id, formerName, signal),
    enabled: open,
    staleTime: 0,
    initialData: initial,
    initialDataUpdatedAt: 0,
  });
  const mentions = query.data;
  const [skipped, setSkipped] = useState(() => new Set<string>());
  useOnChange(open, () => {
    if (!open) return;
    setSkipped(new Set());
    apply.setProblem('');
  });
  const chosen = mentions.filter((m) => m.editable && !skipped.has(key(m)));
  const toggle = (m: Mention, on: boolean) =>
    setSkipped((previous) => {
      const next = new Set(previous);
      if (on) next.delete(key(m));
      else next.add(key(m));
      return next;
    });

  const submit = async () => {
    if (!chosen.length) return;
    const result = await apply.run(() => applyMentions(bot.id, formerName, chosen));
    if (!result) {
      void query.refetch();
      return;
    }
    const { applied } = result;
    onOpenChange(false);
    onApplied(result.mentions);
    await refresh();
    toast.show(applied.length === 1 ? 'Updated 1 mention' : `Updated ${applied.length} mentions`, {
      label: 'Undo',
      run: () => {
        void undoMentions(applied).then(
          () => refresh(),
          () => {
            toast.show('Something changed since; some mentions weren’t undone');
            void refresh();
          },
        );
      },
    });
  };

  return (
    <PanelSheet
      open={open}
      onOpenChange={(next) => {
        if (!apply.busy) onOpenChange(next);
      }}
      title="Update mentions"
      wide
      description={
        <>
          These still say <span className="text-foreground">{formerName}</span>. Review each change
          to <span className="text-foreground">{bot.name}</span>; nothing changes until you update.
        </>
      }
      onSubmit={() => void submit()}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={apply.busy}
          >
            Not now
          </Button>
          <Button type="submit" disabled={apply.busy || !chosen.length}>
            {apply.busy
              ? 'Updating…'
              : chosen.length === 1
                ? 'Update 1 mention'
                : `Update ${chosen.length} mentions`}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {query.isError && (
          <Problem>Couldn’t reload the mentions. The list below is from when you renamed.</Problem>
        )}
        {!mentions.length && (
          <Card
            variant="plain"
            size="none"
            render={<p />}
            className="block px-3.5 py-3 text-sm text-muted-foreground"
          >
            Nothing else says {formerName} any more.
          </Card>
        )}
        {mentions.length > 0 && (
          <Group>
            {mentions.map((m) => (
              <div key={key(m)} className="flex flex-col gap-2 px-3.5 py-3" data-mention={key(m)}>
                <div className="flex items-center gap-3">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-base">{m.label}</span>
                    <span className="truncate text-sm text-muted-foreground">
                      {m.editable
                        ? m.count === 1
                          ? '1 mention'
                          : `${m.count} mentions`
                        : m.reason}
                    </span>
                  </span>
                  {m.editable && (
                    <Switch
                      checked={!skipped.has(key(m))}
                      onCheckedChange={(on) => toggle(m, on)}
                      disabled={apply.busy}
                      aria-label={`Update ${m.label}`}
                    />
                  )}
                </div>
                <ol
                  className={cn(
                    'flex flex-col gap-1.5',
                    !m.editable || skipped.has(key(m)) ? 'opacity-60' : '',
                  )}
                >
                  {keyed(m.lines, (line) => JSON.stringify([line.before, line.after])).map(
                    ({ key, item: line }) => (
                      <li
                        key={key}
                        className="flex flex-col gap-0.5 rounded-[10px] bg-background/60 px-3 py-2 text-sm leading-relaxed"
                      >
                        <Line label="Now" text={line.before} name={formerName} muted />
                        {m.editable && <Line label="After" text={line.after} name={bot.name} />}
                      </li>
                    ),
                  )}
                </ol>
              </div>
            ))}
          </Group>
        )}
        <p className="px-1 text-sm text-muted-foreground">
          Knowledge notes and past conversations stay as they are. They’re history, and messages to{' '}
          {formerName} still reach {bot.name}.
        </p>
        <Problem>{apply.problem}</Problem>
      </div>
    </PanelSheet>
  );
}

function Line({
  label,
  text,
  name,
  muted,
}: {
  label: string;
  text: string;
  name: string;
  muted?: boolean;
}) {
  return (
    <p className="flex min-w-0 gap-2">
      <span className="w-10 shrink-0 text-xs leading-relaxed text-muted-foreground">{label}</span>
      <span
        className={cn(
          'min-w-0 flex-1 break-words whitespace-pre-wrap',
          muted ? 'text-muted-foreground' : 'text-foreground/90',
        )}
      >
        {markName(text, name).map((part, i) =>
          part.mark ? (
            <span
              key={i}
              className={cn(
                'rounded-[4px] px-0.5 font-medium whitespace-nowrap',
                muted ? 'bg-foreground/10 text-foreground/80' : 'bg-foreground/10 text-foreground',
              )}
            >
              {part.text}
            </span>
          ) : (
            part.text
          ),
        )}
      </span>
    </p>
  );
}
