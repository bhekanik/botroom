import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  createAppTrigger,
  newRequestId,
  type AvailableComposioTriggerView,
  type Bot,
} from '@/data';
import { useSettingsNavigation } from '@/routes';
import { useWorkspace } from '@/workspace-context';
import {
  CopyButton,
  Field,
  Mono,
  PanelSheet,
  Problem,
  QuietSelect,
  inputClass,
  primaryButton,
  quietButton,
  textareaClass,
  useBusyAction,
} from '@/forms';

function optionKey(item: AvailableComposioTriggerView): string {
  return `${item.connectionId}::${item.slug}`;
}

function optionLabel(item: AvailableComposioTriggerView): string {
  const who = item.identity ?? item.accountLabel;
  return who ? `${item.label} (${who})` : item.label;
}

export function AppTriggerSheet({
  bot,
  catalog,
  composioWebhookUrl,
  composioWebhookConfigured,
  open,
  onOpenChange,
}: {
  bot: Bot;
  catalog: AvailableComposioTriggerView[];
  composioWebhookUrl: string;
  composioWebhookConfigured: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  if (!open) return null;
  return (
    <AppTriggerForm
      bot={bot}
      catalog={catalog}
      composioWebhookUrl={composioWebhookUrl}
      composioWebhookConfigured={composioWebhookConfigured}
      onOpenChange={onOpenChange}
    />
  );
}

function AppTriggerForm({
  bot,
  catalog,
  composioWebhookUrl,
  composioWebhookConfigured,
  onOpenChange,
}: {
  bot: Bot;
  catalog: AvailableComposioTriggerView[];
  composioWebhookUrl: string;
  composioWebhookConfigured: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, chatId } = useWorkspace();
  const settings = useSettingsNavigation();
  const qc = useQueryClient();
  const save = useBusyAction();

  const [selectedKey, setSelectedKey] = useState<string>(() =>
    catalog[0] ? optionKey(catalog[0]) : '',
  );
  const selected = catalog.find((item) => optionKey(item) === selectedKey) ?? catalog[0] ?? null;

  const [label, setLabel] = useState(() => selected?.label ?? '');
  const [prompt, setPrompt] = useState('');
  const [configValues, setConfigValues] = useState<Record<string, string>>({});
  const [debounceSeconds, setDebounceSeconds] = useState('0');

  async function handleSubmit() {
    if (!selected) {
      save.setProblem('Connect Gmail or another app in Settings → Tools → App connections first.');
      return;
    }
    const trimmedLabel = label.trim() || selected.label;
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      save.setProblem('Enter an instruction for what the bot should do when this event arrives.');
      return;
    }
    const config: Record<string, string> = {};
    for (const field of selected.configFields) {
      const value = (configValues[field.key] ?? '').trim();
      if (field.required && !value) {
        save.setProblem(`Enter ${field.label}.`);
        return;
      }
      if (value) config[field.key] = value;
    }
    const targetChat = chatId ?? state.chats.find((c) => c.botId === bot.id)?.id;
    if (!targetChat) {
      save.setProblem('Open a conversation with this bot first.');
      return;
    }
    const parsedDebounce = Math.max(0, Math.min(300, Number.parseInt(debounceSeconds, 10) || 0));
    await save.run(async () => {
      await createAppTrigger(targetChat, {
        label: trimmedLabel,
        prompt: trimmedPrompt,
        connectionId: selected.connectionId,
        slug: selected.slug,
        ...(Object.keys(config).length ? { config } : {}),
        debounceSeconds: parsedDebounce,
        requestId: newRequestId(),
      });
      await qc.invalidateQueries({ queryKey: ['bot-webhooks', bot.id] });
      onOpenChange(false);
    });
  }

  return (
    <PanelSheet
      open
      onOpenChange={(next) => {
        if (!save.busy) onOpenChange(next);
      }}
      title="Add connected app trigger"
      description="Subscribes to events from Gmail, Calendar, GitHub, Slack, Linear, or Notion through Composio and wakes the bot under unattended guardrails."
      onSubmit={() => void handleSubmit()}
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <button
            type="button"
            disabled={save.busy}
            onClick={() => onOpenChange(false)}
            className={quietButton}
          >
            Cancel
          </button>
          <button type="submit" disabled={save.busy || !selected} className={primaryButton}>
            {save.busy ? 'Enabling…' : 'Enable app trigger'}
          </button>
        </div>
      }
    >
      <fieldset disabled={save.busy} className="flex flex-col gap-4">
        {!composioWebhookConfigured && composioWebhookUrl && (
          <div className="flex flex-col gap-1.5 rounded-[10px] border border-amber-500/40 bg-amber-500/10 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-amber-800 dark:text-amber-200">
                Composio webhook endpoint (set this in Composio and add
                BOTROOM_COMPOSIO_WEBHOOK_SECRET)
              </span>
              <CopyButton value={composioWebhookUrl} label="Copy URL" />
            </div>
            <Mono className="break-all text-xs">{composioWebhookUrl}</Mono>
          </div>
        )}

        {!catalog.length ? (
          <p className="rounded-[10px] border border-border/70 bg-muted/40 p-3 text-sm text-muted-foreground">
            Connect an app to choose which events start a task.{' '}
            <button
              type="button"
              className={quietButton}
              onClick={() => {
                onOpenChange(false);
                settings.open('app-connections');
              }}
            >
              Open app connections
            </button>
          </p>
        ) : (
          <>
            <Field label="Connected app event" htmlFor="app-trigger-event">
              <QuietSelect
                label="Connected app event"
                value={selected ? optionKey(selected) : ''}
                onChange={(value) => {
                  setSelectedKey(value);
                  const next = catalog.find((item) => optionKey(item) === value);
                  if (next) setLabel(next.label);
                  setConfigValues({});
                }}
                options={catalog.map((item) => ({
                  value: optionKey(item),
                  label: optionLabel(item),
                }))}
              />
            </Field>
            {selected && (
              <p className="-mt-2 text-xs text-muted-foreground">{selected.description}</p>
            )}
            <Field label="Trigger name" htmlFor="app-trigger-label">
              <input
                id="app-trigger-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                required
                maxLength={160}
                placeholder="Urgent Gmail alerts"
                className={inputClass}
              />
            </Field>
            {selected?.configFields.map((field) => (
              <Field key={field.key} label={field.label} htmlFor={`app-trigger-cfg-${field.key}`}>
                <input
                  id={`app-trigger-cfg-${field.key}`}
                  value={configValues[field.key] ?? ''}
                  onChange={(e) =>
                    setConfigValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                  required={field.required}
                  placeholder={field.placeholder}
                  className={inputClass}
                />
              </Field>
            ))}
            <Field label="Instruction when triggered" htmlFor="app-trigger-prompt">
              <textarea
                id="app-trigger-prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={3}
                required
                maxLength={4000}
                placeholder={`What should ${bot.name} do when this event arrives?`}
                className={textareaClass}
              />
            </Field>
            <Field
              label="Debounce window (seconds)"
              htmlFor="app-trigger-debounce"
              hint="Combines rapid events for the same email thread or issue into one wake."
            >
              <input
                id="app-trigger-debounce"
                type="number"
                min={0}
                max={300}
                value={debounceSeconds}
                onChange={(e) => setDebounceSeconds(e.target.value)}
                className={inputClass}
              />
            </Field>
          </>
        )}
        <Problem>{save.problem}</Problem>
      </fieldset>
    </PanelSheet>
  );
}
