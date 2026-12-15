import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  createWebhook,
  deleteWebhook,
  editWebhook,
  newRequestId,
  rotateWebhookSecret,
  type Bot,
  type WebhookTriggerView,
} from '@/data';
import { ownsBot } from '@/sharing';
import { useWorkspace } from '@/workspace-context';
import {
  PanelSheet,
  Problem,
  destructiveButton,
  primaryButton,
  quietButton,
  useBusyAction,
} from '@/forms';
import { WebhookEndpointBanner, WebhookFormFields } from './WebhookFormFields';
import { buildWebhookPayload, initialWebhookForm, type WebhookFormState } from './webhook-form';

export function WebhookSheet({
  bot,
  trigger = null,
  open,
  onOpenChange,
}: {
  bot: Bot;
  trigger?: WebhookTriggerView | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  if (!open) return null;
  return (
    <WebhookSheetInner
      key={trigger?.id ?? 'new'}
      bot={bot}
      trigger={trigger}
      onOpenChange={onOpenChange}
    />
  );
}

function WebhookFooter({
  active,
  mayEdit,
  mayDelete,
  busy,
  saving,
  deleting,
  revealedSecret,
  onDelete,
  onCancel,
}: {
  active: boolean;
  mayEdit: boolean;
  mayDelete: boolean;
  busy: boolean;
  saving: boolean;
  deleting: boolean;
  revealedSecret: boolean;
  onDelete: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex w-full items-center justify-between gap-2">
      <div>
        {mayDelete && (
          <button type="button" disabled={busy} onClick={onDelete} className={destructiveButton}>
            {deleting ? 'Removing…' : 'Delete'}
          </button>
        )}
      </div>
      <div className="flex items-center gap-2">
        <button type="button" disabled={busy} onClick={onCancel} className={quietButton}>
          {revealedSecret ? 'Done' : 'Cancel'}
        </button>
        {mayEdit && !revealedSecret && (
          <button type="submit" disabled={busy} className={primaryButton}>
            {saving ? 'Saving…' : active ? 'Save changes' : 'Create webhook'}
          </button>
        )}
      </div>
    </div>
  );
}

function WebhookSheetInner({
  bot,
  trigger,
  onOpenChange,
}: {
  bot: Bot;
  trigger: WebhookTriggerView | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, chatId } = useWorkspace();
  const qc = useQueryClient();
  const save = useBusyAction();
  const remove = useBusyAction();
  const rotate = useBusyAction();

  const [form, setForm] = useState<WebhookFormState>(() => initialWebhookForm(trigger));
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [createdTrigger, setCreatedTrigger] = useState<WebhookTriggerView | null>(null);

  const active = createdTrigger ?? trigger;
  const mayEdit = active ? active.runsAsYou : true;
  const mayDelete = active !== null && (active.runsAsYou || ownsBot(state, bot));
  const busy = save.busy || remove.busy || rotate.busy;

  const updateField = <K extends keyof WebhookFormState>(key: K, value: WebhookFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  async function handleSubmit() {
    const payload = buildWebhookPayload(form);
    if (!payload.label || !payload.prompt) {
      save.setProblem('Enter a trigger name and an instruction for the bot.');
      return;
    }
    await save.run(async () => {
      if (active) {
        await editWebhook(active.id, { ...payload, expectedRevision: active.revision });
        await qc.invalidateQueries({ queryKey: ['bot-webhooks', bot.id] });
        onOpenChange(false);
        return;
      }
      const targetChat = chatId ?? state.chats.find((c) => c.botId === bot.id)?.id;
      if (!targetChat) throw new Error('Open a conversation with this bot first.');
      const res = await createWebhook(targetChat, { ...payload, requestId: newRequestId() });
      setCreatedTrigger(res.webhook);
      setRevealedSecret(res.secret);
      await qc.invalidateQueries({ queryKey: ['bot-webhooks', bot.id] });
    });
  }

  async function handleRotate() {
    if (!active) return;
    await rotate.run(async () => {
      const res = await rotateWebhookSecret(active.id);
      setCreatedTrigger(res.webhook);
      setRevealedSecret(res.secret);
      await qc.invalidateQueries({ queryKey: ['bot-webhooks', bot.id] });
    });
  }

  async function handleDelete() {
    if (!active) return;
    await remove.run(async () => {
      await deleteWebhook(active.id, active.revision);
      await qc.invalidateQueries({ queryKey: ['bot-webhooks', bot.id] });
      onOpenChange(false);
    });
  }

  return (
    <PanelSheet
      open
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
      title={active ? 'Webhook trigger' : 'Add webhook trigger'}
      description="Receive signed HTTP POST events from any service, filter them before waking the bot, and run in an isolated task."
      onSubmit={() => void handleSubmit()}
      footer={
        <WebhookFooter
          active={active !== null}
          mayEdit={mayEdit}
          mayDelete={mayDelete}
          busy={busy}
          saving={save.busy}
          deleting={remove.busy}
          revealedSecret={revealedSecret !== null}
          onDelete={() => void handleDelete()}
          onCancel={() => onOpenChange(false)}
        />
      }
    >
      <fieldset disabled={!mayEdit || busy} className="flex flex-col gap-4">
        {active && (
          <WebhookEndpointBanner
            trigger={active}
            revealedSecret={revealedSecret}
            mayEdit={mayEdit}
            busy={busy}
            rotating={rotate.busy}
            onRotate={() => void handleRotate()}
          />
        )}
        <WebhookFormFields botName={bot.name} form={form} onChange={updateField} />
        <Problem>{save.problem || remove.problem || rotate.problem}</Problem>
      </fieldset>
    </PanelSheet>
  );
}
