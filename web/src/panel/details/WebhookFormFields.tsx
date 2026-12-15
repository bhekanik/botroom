import { KeyRound } from 'lucide-react';
import type { WebhookTriggerView } from '@/data';
import { Switch } from '@/components/ui/switch';
import {
  CopyButton,
  Field,
  Mono,
  QuietSelect,
  inputClass,
  quietButton,
  textareaClass,
} from '@/forms';
import { WEBHOOK_AUTH_OPTIONS, type WebhookAuthMode, type WebhookFormState } from './webhook-form';

export function WebhookEndpointBanner({
  trigger,
  revealedSecret,
  mayEdit,
  busy,
  rotating,
  onRotate,
}: {
  trigger: WebhookTriggerView;
  revealedSecret: string | null;
  mayEdit: boolean;
  busy: boolean;
  rotating: boolean;
  onRotate: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-[10px] border border-border/70 bg-muted/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          Webhook URL
          {!trigger.publicUrlConfigured &&
            ' (tailnet origin; set BOTROOM_WEBHOOK_ORIGIN for Funnel)'}
        </span>
        <CopyButton value={trigger.url} label="Copy URL" />
      </div>
      <Mono className="break-all text-xs">{trigger.url}</Mono>
      {revealedSecret ? (
        <div className="mt-1 flex flex-col gap-1.5 rounded-[8px] border border-amber-500/40 bg-amber-500/10 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-amber-800 dark:text-amber-200">
              Signing secret (shown once; copy now)
            </span>
            <CopyButton value={revealedSecret} label="Copy secret" />
          </div>
          <Mono className="break-all text-xs">{revealedSecret}</Mono>
        </div>
      ) : (
        mayEdit && (
          <div className="pt-1">
            <button type="button" disabled={busy} onClick={onRotate} className={quietButton}>
              <KeyRound aria-hidden className="size-3.5" />
              {rotating ? 'Rotating…' : 'Rotate signing secret'}
            </button>
          </div>
        )
      )}
    </div>
  );
}

export function WebhookFormFields({
  botName,
  form,
  onChange,
}: {
  botName: string;
  form: WebhookFormState;
  onChange: <K extends keyof WebhookFormState>(key: K, value: WebhookFormState[K]) => void;
}) {
  const needsCustomHeader = form.authMode === 'hmac_sha256' || form.authMode === 'shared_secret';
  return (
    <>
      <Field label="Name" htmlFor="webhook-label">
        <input
          id="webhook-label"
          value={form.label}
          onChange={(e) => onChange('label', e.target.value)}
          required
          maxLength={160}
          placeholder="GitHub PR alerts, Home Assistant motion, Stripe invoice…"
          className={inputClass}
        />
      </Field>

      <Field label="Instruction when triggered" htmlFor="webhook-prompt">
        <textarea
          id="webhook-prompt"
          value={form.prompt}
          onChange={(e) => onChange('prompt', e.target.value)}
          rows={3}
          required
          maxLength={4000}
          placeholder={`What should ${botName} do with this event?`}
          className={textareaClass}
        />
      </Field>

      <Field label="Signature verification" htmlFor="webhook-auth">
        <QuietSelect
          label="Signature verification"
          value={form.authMode}
          onChange={(value) => onChange('authMode', value as WebhookAuthMode)}
          options={WEBHOOK_AUTH_OPTIONS}
        />
      </Field>

      {needsCustomHeader && (
        <Field
          label="Custom header name (optional)"
          htmlFor="webhook-header"
          hint={
            form.authMode === 'hmac_sha256'
              ? 'Defaults to X-Webhook-Signature.'
              : 'Defaults to X-Webhook-Secret or Authorization: Bearer.'
          }
        >
          <input
            id="webhook-header"
            value={form.headerName}
            onChange={(e) => onChange('headerName', e.target.value)}
            maxLength={120}
            placeholder={
              form.authMode === 'hmac_sha256' ? 'X-Webhook-Signature' : 'X-Webhook-Secret'
            }
            className={inputClass}
          />
        </Field>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label="Filter header (optional)" htmlFor="webhook-event-header">
          <input
            id="webhook-event-header"
            value={form.eventHeader}
            onChange={(e) => onChange('eventHeader', e.target.value)}
            placeholder="x-github-event"
            className={inputClass}
          />
        </Field>
        <Field label="Allowed header values" htmlFor="webhook-event-values">
          <input
            id="webhook-event-values"
            value={form.eventValues}
            onChange={(e) => onChange('eventValues', e.target.value)}
            placeholder="pull_request, workflow_run"
            className={inputClass}
          />
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Filter JSON field (optional)" htmlFor="webhook-json-field">
          <input
            id="webhook-json-field"
            value={form.jsonField}
            onChange={(e) => onChange('jsonField', e.target.value)}
            placeholder="action or data.state"
            className={inputClass}
          />
        </Field>
        <Field label="Allowed field values" htmlFor="webhook-json-values">
          <input
            id="webhook-json-values"
            value={form.jsonValues}
            onChange={(e) => onChange('jsonValues', e.target.value)}
            placeholder="opened, completed"
            className={inputClass}
          />
        </Field>
      </div>

      <Field
        label="Debounce window (seconds)"
        htmlFor="webhook-debounce"
        hint="Combines bursty events for the same item into one bot wake (0 to 300 seconds)."
      >
        <input
          id="webhook-debounce"
          type="number"
          min={0}
          max={300}
          value={form.debounceSeconds}
          onChange={(e) => onChange('debounceSeconds', e.target.value)}
          className={inputClass}
        />
      </Field>

      <div className="flex items-start justify-between gap-3 rounded-[10px] border border-border/70 p-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-medium">Ignore automated and echo loops</span>
          <span className="text-xs text-muted-foreground">
            Drops requests carrying Auto-Submitted or X-Botroom-Loop headers before waking the bot.
          </span>
        </div>
        <Switch
          checked={form.ignoreBotLoops}
          onCheckedChange={(value) => onChange('ignoreBotLoops', value)}
        />
      </div>

      <div className="flex items-start justify-between gap-3 rounded-[10px] border border-border/70 p-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-medium">Trusted personal source</span>
          <span className="text-xs text-muted-foreground">
            Off keeps read-only unattended guardrails. Turn on only for senders you control (such as
            Home Assistant or your own scripts) to allow own-account writes without approval cards.
            External sends to other people still ask.
          </span>
        </div>
        <Switch
          checked={form.trustedSource}
          onCheckedChange={(value) => onChange('trustedSource', value)}
        />
      </div>
    </>
  );
}
