import { useState } from 'react';
import { createSchedule, newRequestId, type Bot } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { Field, PanelSheet, Problem, QuietSelect, useBusyAction } from '@/forms';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FieldSet } from '@/components/ui/field';

type WatchSourceKind = 'calendar_read' | 'ms_todo';

const SOURCE_OPTIONS: { value: WatchSourceKind; label: string }[] = [
  { value: 'calendar_read', label: 'Google Calendar (new or changed events)' },
  { value: 'ms_todo', label: 'Microsoft To Do (new tasks via paired computer)' },
];

export function ArrivalWatchSheet({
  bot,
  open,
  onOpenChange,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  if (!open) return null;
  return <ArrivalWatchForm bot={bot} onOpenChange={onOpenChange} />;
}

function ArrivalWatchForm({
  bot,
  onOpenChange,
}: {
  bot: Bot;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, chatId, refresh } = useWorkspace();
  const save = useBusyAction();
  const [source, setSource] = useState<WatchSourceKind>('calendar_read');
  const [label, setLabel] = useState('');
  const [filterText, setFilterText] = useState('');
  const [everyMinutes, setEveryMinutes] = useState('5');
  const [prompt, setPrompt] = useState('');

  async function handleSubmit() {
    const trimmedLabel = label.trim();
    const trimmedPrompt = prompt.trim();
    if (!trimmedLabel || !trimmedPrompt) {
      save.setProblem('Enter a watch label and an instruction for the bot.');
      return;
    }
    const minInterval = source === 'ms_todo' ? 1 : 5;
    const minutes = Math.max(
      minInterval,
      Math.min(1440, Number.parseInt(everyMinutes, 10) || minInterval),
    );
    const targetChat = chatId ?? state.chats.find((c) => c.botId === bot.id)?.id;
    if (!targetChat) {
      save.setProblem('Open a conversation with this bot first.');
      return;
    }
    const args: Record<string, unknown> =
      source === 'calendar_read'
        ? filterText.trim()
          ? { query: filterText.trim() }
          : {}
        : filterText.trim()
          ? { list: filterText.trim(), status: 'open' }
          : { status: 'open' };
    await save.run(async () => {
      await createSchedule(targetChat, {
        prompt: trimmedPrompt,
        spec: {
          type: 'arrival_watch',
          source: { tool: source, args },
          label: trimmedLabel,
          everyMinutes: minutes,
        },
        requestId: newRequestId(),
      });
      await refresh();
      onOpenChange(false);
    });
  }

  return (
    <PanelSheet
      open
      onOpenChange={(next) => {
        if (!save.busy) onOpenChange(next);
      }}
      title="Watch a connected source"
      description="Checks for new items without spending model tokens until something actually arrives. Wakes the bot under unattended guardrails."
      onSubmit={() => void handleSubmit()}
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button disabled={save.busy} onClick={() => onOpenChange(false)} variant="outline">
            Cancel
          </Button>
          <Button type="submit" disabled={save.busy}>
            {save.busy ? 'Saving…' : 'Start watching'}
          </Button>
        </div>
      }
    >
      <FieldSet disabled={save.busy}>
        <Field label="Source" htmlFor="watch-source">
          <QuietSelect
            label="Source"
            value={source}
            onChange={(value) => {
              const next = value as WatchSourceKind;
              setSource(next);
              setEveryMinutes(next === 'ms_todo' ? '1' : '5');
            }}
            options={SOURCE_OPTIONS}
          />
        </Field>
        <Field label="Watch label" htmlFor="watch-label">
          <Input
            id="watch-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            required
            maxLength={254}
            placeholder={source === 'calendar_read' ? 'Primary calendar' : 'My Day tasks'}
          />
        </Field>
        <Field
          label={
            source === 'calendar_read' ? 'Calendar keywords (optional)' : 'List name (optional)'
          }
          htmlFor="watch-filter"
        >
          <Input
            id="watch-filter"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            maxLength={200}
            placeholder={source === 'calendar_read' ? 'dentist, flight, school' : 'Inbox'}
          />
        </Field>
        <Field
          label="Check every (minutes)"
          htmlFor="watch-interval"
          hint={source === 'ms_todo' ? 'Minimum 1 minute.' : 'Minimum 5 minutes.'}
        >
          <Input
            id="watch-interval"
            type="number"
            min={source === 'ms_todo' ? 1 : 5}
            max={1440}
            value={everyMinutes}
            onChange={(e) => setEveryMinutes(e.target.value)}
          />
        </Field>
        <Field label="Instruction when new items arrive" htmlFor="watch-prompt">
          <Textarea
            id="watch-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            required
            maxLength={4000}
            placeholder={`What should ${bot.name} do when something new arrives?`}
          />
        </Field>
        <Problem>{save.problem}</Problem>
      </FieldSet>
    </PanelSheet>
  );
}
