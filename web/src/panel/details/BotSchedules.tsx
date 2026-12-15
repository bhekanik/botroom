import { panelSnapshot, scheduleDescription, type Bot, type Schedule } from '@/data';
import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { useWorkspace } from '@/workspace-context';
import { Group, Row } from '@/forms';
import { Section } from '../rows';
import { usePanelSpot } from '../panel-focus';
import { ScheduleSheet } from './ScheduleSheet';
import { ScheduleRow } from './ScheduleRow';

export function Schedules({ bot, onNew }: { bot: Bot; onNew: () => void }) {
  const { state, chatId, openChat } = useWorkspace();
  const schedules = panelSnapshot(state).schedules.filter(
    (s) => s.botId === bot.id && s.spec.type !== 'arrival_watch',
  );
  const proposals = state.scheduleProposals.filter(
    (p) => p.status === 'pending' && p.chatId === chatId,
  );
  const spot = useRef<HTMLDivElement>(null);
  usePanelSpot('schedules', spot);
  const [editing, setEditing] = useState<string | null>(null);
  const liveEdit = schedules.find((s) => s.id === editing) ?? null;
  const [lastEdit, setLastEdit] = useState<Schedule | null>(null);
  useEffect(() => {
    if (liveEdit) setLastEdit(liveEdit);
  }, [liveEdit]);
  const edited = liveEdit ?? (lastEdit?.id === editing ? lastEdit : null);
  const removed = editing !== null && liveEdit === null;
  return (
    <div
      ref={spot}
      tabIndex={-1}
      data-panel-spot="schedules"
      className="scroll-mt-4 rounded-[14px] outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <Section title="Schedules">
        <Group>
          {proposals.map((p) => (
            <Row
              key={p.id}
              label={p.prompt}
              help={`Needs your approval · ${scheduleDescription(p.spec, state.settings.timezone)}`}
              onClick={() => openChat(bot.id, p.chatId, `schedule-${p.id}`)}
            />
          ))}
          {schedules.map((s) => (
            <ScheduleRow
              key={s.id}
              schedule={s}
              zone={state.settings.timezone}
              botName={bot.name}
              onEdit={() => setEditing(s.id)}
            />
          ))}
          <button
            type="button"
            onClick={onNew}
            className="flex h-11 w-full items-center gap-2.5 px-3.5 text-sm font-medium text-foreground/85 transition-colors duration-[120ms] hover:bg-accent/60 hover:text-foreground"
          >
            <span
              aria-hidden
              className="flex size-6 shrink-0 items-center justify-center rounded-md bg-background/80 text-muted-foreground"
            >
              <Plus className="size-3.5" strokeWidth={2} />
            </span>
            Schedule a task…
          </button>
        </Group>
        <ScheduleSheet
          bot={bot}
          schedule={edited}
          removed={removed}
          open={editing !== null}
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
        />
      </Section>
    </div>
  );
}
