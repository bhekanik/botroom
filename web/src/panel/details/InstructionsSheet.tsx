import { useState } from 'react';
import {
  changePreference,
  stepOnboarding,
  undoPreference,
  preferenceRevision,
  shortTime,
  undoFailure,
  type Bot,
} from '@/data';
import { isSuperseded, lastWorkspaceChange } from '@/transcript';
import { ownerOnlyLine, ownsBot } from '@/sharing';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components';
import { useWorkspace } from '@/workspace-context';
import { PanelSheet, Problem } from '@/forms';
import { useBusyAction as useAction } from '@/forms';
import { useOnEntry } from './use-on-entry';
import { Textarea } from '@/components/ui/textarea';

type Opened = {
  botId: string;
  chatId: string | null;
  revision: number | undefined;
  text: string;
};

function BotEditUndoBanner({
  botId,
  busy,
  onUndo,
}: {
  botId: string;
  busy: boolean;
  onUndo: (id: number) => void;
}) {
  const { state } = useWorkspace();
  const latest = lastWorkspaceChange(state.preferenceAudit, `responsibility:${botId}`);
  const approved = latest?.actor === 'human_exact_review';
  if (!latest || (latest.actor !== 'bot' && !approved)) return null;
  if (isSuperseded(latest, state.preferenceAudit)) return null;
  return (
    <div className="flex items-center justify-between gap-2 rounded-[8px] border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <span>
        {approved ? 'You approved a bot’s change' : 'Last updated automatically'}
        {latest.created ? ` · ${shortTime(latest.created, state.settings.timezone)}` : ''}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={() => onUndo(latest.id)}
      >
        Undo
      </Button>
    </div>
  );
}

export function InstructionsSheet({
  bot,
  open,
  onOpenChange,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, chatId, chat, refresh, openChat } = useWorkspace();
  const toast = useToast();
  const save = useAction();
  const setup = useAction();
  const [draft, setDraft] = useState<{ value: string; opened: Opened | null }>({
    value: '',
    opened: null,
  });
  const { value } = draft;
  useOnEntry(open ? 'open' : null, () => {
    const text = bot.instructions ?? '';
    setDraft({
      value: text,
      opened: {
        botId: bot.id,
        chatId,
        revision: preferenceRevision(state, `responsibility:${bot.id}`),
        text,
      },
    });
    save.setProblem('');
    setup.setProblem('');
  });

  const mine = ownsBot(state, bot);
  const undoBotEdit = async (id: number) => {
    const ok = await save.run(() =>
      undoPreference({
        botId: bot.id,
        id,
        expectedRevision: id,
      }),
    );
    if (!ok) return;
    onOpenChange(false);
    await refresh();
  };
  const onboarding =
    mine && state.onboarding?.botId === bot.id && chat && !chat.parentId ? state.onboarding : null;
  const submit = async () => {
    const scope = draft.opened;
    const next = value.trim();
    if (!scope || !next || next === scope.text.trim()) {
      onOpenChange(false);
      return;
    }
    const result = await save.run(() =>
      changePreference({
        botId: scope.botId,
        ...(scope.chatId ? { chatId: scope.chatId } : {}),
        setting: 'responsibility',
        ...(scope.revision !== undefined ? { expectedRevision: scope.revision } : {}),
        value: next,
      }),
    );
    if (!result) return;
    onOpenChange(false);
    await refresh();
    const id = result.revision;
    toast.show(
      'Instructions saved',
      typeof id === 'number'
        ? {
            label: 'Undo',
            run: () => {
              void undoPreference({
                botId: scope.botId,
                ...(scope.chatId ? { chatId: scope.chatId } : {}),
                id,
                expectedRevision: id,
              }).then(
                () => refresh(),
                (error) => {
                  toast.show(undoFailure(error));
                  void refresh();
                },
              );
            },
          }
        : undefined,
    );
  };
  const redoSetup = async () => {
    if (!onboarding || !chat) return;
    const ok = await setup.run(async () => {
      await stepOnboarding(chat.id, {
        botId: bot.id,
        expectedRevision: onboarding.revision,
        action: 'edit',
      });
      return true;
    });
    if (!ok) return;
    onOpenChange(false);
    await refresh();
    openChat(bot.id, chat.id);
  };

  return (
    <PanelSheet
      open={open}
      onOpenChange={(next) => {
        if (!save.busy) onOpenChange(next);
      }}
      title="Instructions"
      description={`What ${bot.name} does and how. It reads this before every task.`}
      onSubmit={() => {
        if (mine) void submit();
      }}
      footer={
        mine ? (
          <>
            {onboarding && (
              <Button
                type="button"
                variant="ghost"
                className="mr-auto"
                disabled={setup.busy || save.busy}
                onClick={() => void redoSetup()}
              >
                {setup.busy ? 'Opening…' : 'Redo setup in chat'}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={save.busy}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={save.busy || !value.trim()}>
              {save.busy ? 'Saving…' : 'Save'}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-3">
        {!mine && <p className="text-sm text-muted-foreground">{ownerOnlyLine(bot)}</p>}
        {mine && (
          <BotEditUndoBanner
            botId={bot.id}
            busy={save.busy}
            onUndo={(id) => void undoBotEdit(id)}
          />
        )}
        <Textarea
          value={value}
          onChange={(e) => {
            const next = e.target.value;
            setDraft((current) => ({ ...current, value: next }));
          }}
          rows={12}
          maxLength={16000}
          aria-label="Instructions"
          placeholder="What this bot does"
          readOnly={!mine}
          className="min-h-60"
        />
        <Problem>{save.problem || setup.problem}</Problem>
      </div>
    </PanelSheet>
  );
}
