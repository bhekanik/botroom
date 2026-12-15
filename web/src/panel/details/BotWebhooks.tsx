import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, CalendarClock, Plus, ShieldCheck, Webhook, Zap } from 'lucide-react';
import {
  enableWebhook,
  errorMessage,
  readBotWebhooks,
  type Bot,
  type WebhookTriggerView,
} from '@/data';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { Group, Problem } from '@/forms';
import { Section, TextAction } from '../rows';
import { WebhookDeliveriesSheet } from './WebhookDeliveriesSheet';
import { WebhookSheet } from './WebhookSheet';
import { ArrivalWatchSheet } from './ArrivalWatchSheet';
import { AppTriggerSheet } from './AppTriggerSheet';

const AUTH_LABELS: Record<WebhookTriggerView['authMode'], string> = {
  standard_webhooks: 'Standard Webhooks',
  github: 'GitHub',
  stripe: 'Stripe',
  linear: 'Linear',
  hmac_sha256: 'HMAC-SHA256',
  shared_secret: 'Shared secret',
};

function triggerMeta(trigger: WebhookTriggerView): string {
  const parts = [
    trigger.sourceKind === 'composio'
      ? `App event · ${trigger.composioSlug ?? 'Composio'}`
      : AUTH_LABELS[trigger.authMode],
  ];
  if (trigger.trustedSource) parts.push('Trusted source');
  if (!trigger.enabled) parts.push('Paused');
  else if (trigger.testCaptureUntil && trigger.testCaptureUntil > Date.now())
    parts.push('Listening for test');
  else if (trigger.lastDeliveryAt)
    parts.push(
      `Last hit ${new Date(trigger.lastDeliveryAt).toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
      })}`,
    );
  return parts.join(' · ');
}

export function BotWebhooks({ bot }: { bot: Bot }) {
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [creatingAppTrigger, setCreatingAppTrigger] = useState(false);
  const [creatingWatch, setCreatingWatch] = useState(false);
  const [editing, setEditing] = useState<WebhookTriggerView | null>(null);
  const [inspecting, setInspecting] = useState<WebhookTriggerView | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const [problem, setProblem] = useState('');

  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['bot-webhooks', bot.id],
    queryFn: () => readBotWebhooks(bot.id),
  });

  const failure = error && (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
      <Problem>
        {data
          ? 'Couldn’t update event triggers. Showing the last list.'
          : 'Couldn’t load event triggers.'}
      </Problem>
      <TextAction disabled={isFetching} onClick={() => void refetch()}>
        Try again
      </TextAction>
    </div>
  );
  if (!data) {
    return (
      <Section title="Event triggers">
        {failure ?? (
          <p role="status" className="px-3.5 py-2 text-sm text-muted-foreground">
            Loading event triggers…
          </p>
        )}
      </Section>
    );
  }

  const webhooks = data.webhooks;

  async function toggleEnabled(trigger: WebhookTriggerView, enabled: boolean) {
    setProblem('');
    setToggling(trigger.id);
    try {
      await enableWebhook(trigger.id, enabled);
      await qc.invalidateQueries({ queryKey: ['bot-webhooks', bot.id] });
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setToggling(null);
    }
  }

  return (
    <Section title="Event triggers">
      {failure}
      <Group>
        {webhooks.map((trigger) => (
          <div key={trigger.id} data-webhook={trigger.id}>
            <div className="flex min-h-11 items-center gap-3 px-3.5 py-2.5">
              <button
                type="button"
                onClick={() => setEditing(trigger)}
                aria-label={`Edit webhook “${trigger.label}”`}
                className="-my-1 -ml-1.5 flex min-w-0 flex-1 flex-col gap-0.5 rounded-[8px] px-1.5 py-1 text-left transition-colors duration-[120ms] hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
              >
                <span className="flex items-center gap-1.5 truncate text-base">
                  {trigger.sourceKind === 'composio' ? (
                    <Zap aria-hidden className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                  ) : (
                    <Webhook aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate">{trigger.label}</span>
                  {trigger.trustedSource && (
                    <ShieldCheck
                      aria-label="Trusted personal source"
                      className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                    />
                  )}
                </span>
                <span className="truncate text-sm text-muted-foreground">
                  {triggerMeta(trigger)}
                </span>
              </button>
              <TextAction
                onClick={() => setInspecting(trigger)}
                aria-label={`Inspect deliveries for “${trigger.label}”`}
              >
                <Activity aria-hidden className="mr-1 inline size-3.5" />
                Logs
              </TextAction>
              <Switch
                checked={trigger.enabled}
                disabled={toggling === trigger.id}
                onCheckedChange={(value) => void toggleEnabled(trigger, value)}
                aria-label={`${trigger.enabled ? 'Pause' : 'Resume'} “${trigger.label}”`}
              />
            </div>
          </div>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className="flex h-11 w-full items-center gap-2.5 px-3.5 text-sm font-medium text-foreground/85 transition-colors duration-[120ms] hover:bg-accent/60 hover:text-foreground"
              >
                <span
                  aria-hidden
                  className="flex size-6 shrink-0 items-center justify-center rounded-md bg-background/80 text-muted-foreground"
                >
                  <Plus className="size-3.5" strokeWidth={2} />
                </span>
                Add trigger…
              </button>
            }
          />
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuItem onClick={() => setCreatingAppTrigger(true)}>
              <Zap aria-hidden className="size-4" strokeWidth={1.75} />
              App trigger (Gmail, GitHub…)
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setCreating(true)}>
              <Webhook aria-hidden className="size-4" strokeWidth={1.75} />
              Webhook trigger…
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setCreatingWatch(true)}>
              <CalendarClock aria-hidden className="size-4" strokeWidth={1.75} />
              Watch calendar or To Do…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </Group>
      <Problem>{problem}</Problem>
      <AppTriggerSheet
        bot={bot}
        catalog={data.composioCatalog ?? []}
        composioWebhookUrl={data.composioWebhookUrl ?? ''}
        composioWebhookConfigured={Boolean(data.composioWebhookConfigured)}
        open={creatingAppTrigger}
        onOpenChange={setCreatingAppTrigger}
      />
      <WebhookSheet
        bot={bot}
        trigger={editing}
        open={creating || editing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false);
            setEditing(null);
          }
        }}
      />
      <ArrivalWatchSheet bot={bot} open={creatingWatch} onOpenChange={setCreatingWatch} />
      <WebhookDeliveriesSheet
        trigger={inspecting}
        open={inspecting !== null}
        onOpenChange={(open) => {
          if (!open) setInspecting(null);
        }}
      />
    </Section>
  );
}
