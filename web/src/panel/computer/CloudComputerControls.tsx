import { useOnChange } from '@/lib';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  releaseBotComputer,
  takeOverBotComputer,
  type CloudActionBody,
  type CloudJob,
} from '@/data';
import type { BotComputerActed } from '../../../../contracts/generated/client.generated.mjs';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/workspace-context';
import { Confirm } from '../Confirm';
import { Field, inputClass, PanelSheet, Problem, textareaClass } from '@/forms';
import { useBusyAction as useAction } from '@/forms';
import { botActionsKey } from './computer-stage-store';

export type Control = 'type' | 'press' | 'shell' | null;

export function TakeOverDialog({
  chatId,
  botId,
  botName,
  job,
  open,
  onOpenChange,
  onTakenOver,
}: {
  chatId: string;
  botId?: string;
  botName: string;
  job: CloudJob;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTakenOver?: () => void;
}) {
  const { refresh } = useWorkspace();
  const queryClient = useQueryClient();
  return (
    <Confirm
      open={open}
      onOpenChange={onOpenChange}
      title={`Take control from ${botName}?`}
      confirmLabel="Take control"
      workingLabel="Preparing browser…"
      workingDetail="Stopping background tasks and reloading the open page…"
      destructive={false}
      description={`${botName} waits where it is. Botroom stops anything it left running in the computer and reloads the open page. Then the screen is yours until you hand it back.`}
      onConfirm={async () => {
        await takeOverBotComputer(chatId, { jobId: job.id });
        await Promise.allSettled([
          refresh(chatId),
          ...(botId ? [queryClient.invalidateQueries({ queryKey: botActionsKey(botId) })] : []),
        ]);
        onTakenOver?.();
      }}
    />
  );
}

export function ReleaseDialog({
  chatId,
  job,
  open,
  onOpenChange,
  onReleased,
}: {
  chatId: string;
  job: CloudJob;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReleased: () => void;
}) {
  const { refresh } = useWorkspace();
  const [checkpoint, setCheckpoint] = useState(false);
  useOnChange(open, () => {
    if (open) setCheckpoint(false);
  });
  return (
    <Confirm
      open={open}
      onOpenChange={onOpenChange}
      title="Release and pause?"
      confirmLabel="Release & pause"
      destructive={false}
      description="The computer pauses with its files kept. Nothing runs on it until it’s started again."
      onConfirm={async () => {
        await releaseBotComputer(chatId, {
          jobId: job.id,
          status: 'completed',
          ...(checkpoint
            ? {
                attestation: {
                  cloneSafe: true,
                  identityFree: true,
                  quiescent: true,
                  sensitive: false,
                },
              }
            : {}),
        });
        onReleased();
        await refresh();
      }}
    >
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={checkpoint}
          onChange={(e) => setCheckpoint(e.target.checked)}
          className="mt-0.5 size-4 accent-foreground"
        />
        <span>
          Save it as the clean starting point for new computers. I confirm it’s idle, holds no
          sensitive data, passwords or signed-in accounts, and is safe to copy.
        </span>
      </label>
    </Confirm>
  );
}

export function ControlSheet({
  mode,
  onClose,
  run,
}: {
  mode: Control;
  onClose: () => void;
  run: (body: CloudActionBody) => Promise<BotComputerActed>;
}) {
  const action = useAction();
  const [value, setValue] = useState('');
  const [output, setOutput] = useState('');
  useOnChange(mode, () => {
    if (!mode) return;
    setValue('');
    setOutput('');
    action.setProblem('');
  });
  const submit = async () => {
    if (!mode || !value.trim()) return;
    const body: CloudActionBody =
      mode === 'type'
        ? { type: 'type', text: value }
        : mode === 'press'
          ? {
              type: 'press',
              keys: value
                .split(',')
                .map((k) => k.trim())
                .filter(Boolean),
            }
          : { type: 'shell', command: value, timeoutMs: 30000 };
    const result = await action.run(() => run(body));
    if (!result) return;
    if (mode === 'shell')
      setOutput(
        typeof result.output === 'string' && result.output
          ? result.output
          : `Exited ${String(result.exitCode ?? '')}`,
      );
    else onClose();
  };
  const copy = {
    type: {
      title: 'Type text',
      label: 'Text',
      hint: 'Typed where the cursor is on this computer. Your input is not sent to the model.',
    },
    press: {
      title: 'Press keys',
      label: 'Keys',
      hint: 'Separated by commas, for example ctrl,l or enter.',
    },
    shell: {
      title: 'Run a command',
      label: 'Command',
      hint: 'Runs in the isolated cloud computer for at most 30 seconds, with no access to your computers or vault. It starts in an empty folder; the bot’s files are in /home/botroom.',
    },
  }[mode ?? 'type'];
  return (
    <PanelSheet
      open={!!mode}
      onOpenChange={(open) => {
        if (!open && !action.busy) onClose();
      }}
      title={copy.title}
      onSubmit={() => void submit()}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={action.busy}>
            {output ? 'Done' : 'Cancel'}
          </Button>
          <Button type="submit" disabled={action.busy || !value.trim()}>
            {action.busy ? 'Sending…' : mode === 'shell' ? 'Run' : 'Send'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={copy.label} htmlFor="cloud-input" hint={copy.hint}>
          {mode === 'shell' ? (
            <textarea
              id="cloud-input"
              rows={3}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className={`${textareaClass} font-mono text-sm`}
            />
          ) : (
            <input
              id="cloud-input"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              autoComplete="off"
              className={inputClass}
            />
          )}
        </Field>
        {output && (
          <pre className="scroll-quiet max-h-64 overflow-auto rounded-[10px] bg-background/60 p-3 font-mono text-xs whitespace-pre-wrap break-words">
            {output}
          </pre>
        )}
        <Problem>{action.problem}</Problem>
      </div>
    </PanelSheet>
  );
}
