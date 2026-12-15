import type { WebhookTriggerView } from '@/data';

export type WebhookAuthMode = WebhookTriggerView['authMode'];

export type WebhookFormState = {
  label: string;
  prompt: string;
  authMode: WebhookAuthMode;
  headerName: string;
  eventHeader: string;
  eventValues: string;
  jsonField: string;
  jsonValues: string;
  ignoreBotLoops: boolean;
  debounceSeconds: string;
  trustedSource: boolean;
};

export const WEBHOOK_AUTH_OPTIONS: { value: WebhookAuthMode; label: string }[] = [
  { value: 'standard_webhooks', label: 'Standard Webhooks (Svix / Composio)' },
  { value: 'github', label: 'GitHub (X-Hub-Signature-256)' },
  { value: 'stripe', label: 'Stripe (Stripe-Signature)' },
  { value: 'linear', label: 'Linear (Linear-Signature)' },
  { value: 'hmac_sha256', label: 'Custom HMAC-SHA256 header' },
  { value: 'shared_secret', label: 'Shared secret / Bearer token' },
];

export function initialWebhookForm(trigger: WebhookTriggerView | null): WebhookFormState {
  return {
    label: trigger?.label ?? '',
    prompt: trigger?.prompt ?? '',
    authMode: trigger?.authMode ?? 'standard_webhooks',
    headerName: trigger?.headerName ?? '',
    eventHeader: trigger?.filter?.eventHeader ?? '',
    eventValues: trigger?.filter?.eventValues?.join(', ') ?? '',
    jsonField: trigger?.filter?.jsonField ?? '',
    jsonValues: trigger?.filter?.jsonValues?.join(', ') ?? '',
    ignoreBotLoops: trigger?.filter?.ignoreBotLoops !== false,
    debounceSeconds: String(trigger?.debounceSeconds ?? 0),
    trustedSource: trigger?.trustedSource ?? false,
  };
}

function parseList(value: string): string[] | undefined {
  const items = value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return items.length ? items : undefined;
}

export function buildWebhookPayload(form: WebhookFormState) {
  const eh = form.eventHeader.trim();
  const ev = parseList(form.eventValues);
  const jf = form.jsonField.trim();
  const jv = parseList(form.jsonValues);
  const needsHeader = form.authMode === 'hmac_sha256' || form.authMode === 'shared_secret';
  const filter =
    !eh && !jf && form.ignoreBotLoops
      ? null
      : {
          ...(eh && ev ? { eventHeader: eh, eventValues: ev } : {}),
          ...(jf && jv ? { jsonField: jf, jsonValues: jv } : {}),
          ignoreBotLoops: form.ignoreBotLoops,
        };
  return {
    label: form.label.trim(),
    prompt: form.prompt.trim(),
    authMode: form.authMode,
    headerName: needsHeader && form.headerName.trim() ? form.headerName.trim() : null,
    filter,
    debounceSeconds: Math.max(0, Math.min(300, Number.parseInt(form.debounceSeconds, 10) || 0)),
    trustedSource: form.trustedSource,
  };
}
