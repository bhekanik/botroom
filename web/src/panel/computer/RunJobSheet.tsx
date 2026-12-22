import { useOnChange } from '@/lib';
import { useState } from 'react';
import { newRequestId, resetNativeSession, submitJob, type JobBody, type Bot } from '@/data';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components';
import { useWorkspace } from '@/workspace-context';
import { Confirm } from '../Confirm';
import { SelectField, Field, inputClass, PanelSheet, Problem, textareaClass } from '@/forms';
import { useEnsureChat } from '../use-chat';
import { useBusyAction as useAction } from '@/forms';
import { useSettingsNavigation } from '@/routes';

const KINDS = [
  { value: 'command', label: 'Configured command' },
  { value: 'codex', label: 'Codex session' },
  { value: 'claude', label: 'Claude Code session' },
] as const;
const AUTO = 'auto';

function jobBody(
  kind: string,
  form: { workspaceId: string; workerId: string; command: string; args: string; prompt: string },
): JobBody {
  const placement = {
    workspaceId: form.workspaceId,
    ...(form.workerId && form.workerId !== AUTO ? { workerId: form.workerId } : {}),
  };
  if (kind === 'command') {
    let args: unknown;
    try {
      args = JSON.parse(form.args);
    } catch {
      throw new Error('Arguments must be a JSON array, for example ["--help"].');
    }
    return { kind: 'command', ...placement, command: form.command, args };
  }
  return { kind: 'agent', ...placement, engine: kind, prompt: form.prompt };
}

export function RunJobSheet({
  bot,
  open,
  onOpenChange,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, refresh } = useWorkspace();
  const settings = useSettingsNavigation();
  const ensureChat = useEnsureChat(bot.id);
  const action = useAction();
  const [kind, setKind] = useState<string>('command');
  const [form, setForm] = useState({
    workspaceId: '',
    workerId: AUTO,
    command: '',
    args: '["--help"]',
    prompt: '',
  });
  useOnChange(open, () => {
    if (!open) return;
    setKind('command');
    setForm({ workspaceId: '', workerId: AUTO, command: '', args: '["--help"]', prompt: '' });
    action.setProblem('');
  });
  const computers = [
    { value: AUTO, label: 'Automatic: eligible computers first' },
    ...state.workers
      .filter((w) => !w.revoked)
      .map((w) => ({ value: w.id, label: `${w.name}${w.online ? '' : ' · offline'}` })),
  ];
  const submit = async () => {
    const ok = await action.run(async () => {
      const job = jobBody(kind, form);
      const chatId = await ensureChat();
      await submitJob(chatId, { requestId: newRequestId(), job });
      return true;
    });
    if (ok) {
      onOpenChange(false);
      await refresh();
    }
  };
  const paired = state.workers.some((w) => !w.revoked);
  const ready =
    paired &&
    !!form.workspaceId.trim() &&
    (kind === 'command' ? !!form.command.trim() : !!form.prompt.trim());
  return (
    <PanelSheet
      open={open}
      onOpenChange={(next) => {
        if (!action.busy) onOpenChange(next);
      }}
      title="Run on a computer"
      description="Uses the computer’s own tools and sign-ins. Anything not already approved is denied."
      onSubmit={() => void submit()}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={action.busy}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={action.busy || !ready}>
            {action.busy ? 'Starting…' : 'Start job'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {!paired && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[12px] bg-card px-3.5 py-3 text-sm text-muted-foreground"
          >
            <span className="min-w-0 flex-1">
              No computer is paired yet, so a job has nowhere to run.
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onOpenChange(false);
                settings.open('computers');
              }}
            >
              Add a computer
            </Button>
          </div>
        )}
        <Field label="Job" htmlFor="job-kind">
          <SelectField id="job-kind" label="Job" value={kind} options={KINDS} onChange={setKind} />
        </Field>
        <Field
          label="Workspace ID"
          htmlFor="job-workspace"
          hint="The folder name configured on the computer."
        >
          <input
            id="job-workspace"
            required
            maxLength={160}
            value={form.workspaceId}
            onChange={(e) => setForm({ ...form, workspaceId: e.target.value })}
            className={inputClass}
          />
        </Field>
        <Field label="Computer" htmlFor="job-worker">
          <SelectField
            id="job-worker"
            label="Computer"
            value={form.workerId}
            options={computers}
            onChange={(workerId) => setForm({ ...form, workerId })}
          />
        </Field>
        {kind === 'command' ? (
          <>
            <Field label="Command name" htmlFor="job-command">
              <input
                id="job-command"
                required
                maxLength={160}
                value={form.command}
                onChange={(e) => setForm({ ...form, command: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label="Arguments" htmlFor="job-args" hint="A JSON array.">
              <textarea
                id="job-args"
                rows={3}
                value={form.args}
                onChange={(e) => setForm({ ...form, args: e.target.value })}
                className={`${textareaClass} font-mono text-sm`}
              />
            </Field>
          </>
        ) : (
          <Field label="Task" htmlFor="job-prompt">
            <textarea
              id="job-prompt"
              rows={5}
              maxLength={24000}
              value={form.prompt}
              onChange={(e) => setForm({ ...form, prompt: e.target.value })}
              className={textareaClass}
            />
          </Field>
        )}
        <Problem>{action.problem}</Problem>
      </div>
    </PanelSheet>
  );
}

export function FreshSessionDialog({
  chatId,
  open,
  onOpenChange,
}: {
  chatId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const toast = useToast();
  const [engine, setEngine] = useState<'codex' | 'claude'>('codex');
  const [workspaceId, setWorkspaceId] = useState('');
  useOnChange(open, () => {
    if (!open) return;
    setEngine('codex');
    setWorkspaceId('');
  });
  return (
    <Confirm
      open={open}
      onOpenChange={onOpenChange}
      title="Start the next session clean?"
      confirmLabel="Start clean"
      description="This chat keeps its history, but the next Codex or Claude Code job in this workspace won’t remember earlier sessions there. Check the computer for unfinished work first."
      onConfirm={async () => {
        if (!workspaceId.trim()) throw new Error('Enter the workspace ID.');
        const trimmed = workspaceId.trim();
        await resetNativeSession(chatId, {
          engine,
          workspaceId: trimmed,
          confirmed: true,
        });
        toast.show(
          `Next ${engine === 'claude' ? 'Claude Code' : 'Codex'} session in ${trimmed} will start clean`,
        );
      }}
    >
      <div className="flex flex-col gap-3">
        <Field label="Engine" htmlFor="fresh-engine">
          <SelectField
            id="fresh-engine"
            label="Engine"
            value={engine}
            options={KINDS.filter((k) => k.value !== 'command')}
            onChange={(value) => setEngine(value === 'claude' ? 'claude' : 'codex')}
          />
        </Field>
        <Field label="Workspace ID" htmlFor="fresh-workspace">
          <input
            id="fresh-workspace"
            value={workspaceId}
            maxLength={160}
            onChange={(e) => setWorkspaceId(e.target.value)}
            className={inputClass}
          />
        </Field>
      </div>
    </Confirm>
  );
}
