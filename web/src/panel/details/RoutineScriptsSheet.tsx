import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, FileCode2, RotateCcw, Trash2 } from 'lucide-react';
import { age, errorMessage, type Bot } from '@/data';
import { useToast } from '@/components';
import { PanelSheet, Problem, quietButton, useBusyAction as useAction } from '@/forms';
import { Confirm } from '../Confirm';
import { Empty, LoadFailed } from '../rows';
import {
  deleteBotRoutineScript,
  resetBotRoutineScriptState,
  routineScriptDetailKey,
  routineScriptDetailQuery,
  routineScriptsKey,
  routineScriptsQuery,
  type RoutineScriptSummary,
} from './routine-scripts-api';

function statusBadge(status: RoutineScriptSummary['lastStatus']) {
  if (status === 'ok')
    return {
      label: 'OK',
      className: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
    };
  if (status === 'error')
    return {
      label: 'Error',
      className: 'bg-destructive/12 text-destructive',
    };
  if (status === 'blocked')
    return {
      label: 'Blocked',
      className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    };
  return {
    label: 'Not run',
    className: 'bg-muted text-muted-foreground',
  };
}

function runSummary(script: RoutineScriptSummary): string {
  const parts: string[] = [`v${script.version}`];
  parts.push(script.runCount === 1 ? '1 run' : `${script.runCount} runs`);
  if (script.failureCount > 0) parts.push(`${script.failureCount} failed`);
  if (script.lastDurationMs !== null) parts.push(`${script.lastDurationMs} ms`);
  if (script.lastRunAt !== null) {
    const elapsed = age(script.lastRunAt);
    parts.push(elapsed === 'now' ? 'just now' : `${elapsed} ago`);
  }
  if (script.hasState) parts.push('saved cursor');
  return parts.join(' · ');
}

function RoutineScriptDetailBody({
  botId,
  script,
  onMutated,
}: {
  botId: string;
  script: RoutineScriptSummary;
  onMutated: () => Promise<void>;
}) {
  const detail = useQuery(routineScriptDetailQuery(botId, script.name));
  const toast = useToast();
  const action = useAction();
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (detail.isLoading) {
    return <p className="px-3.5 pb-3 text-xs text-muted-foreground">Loading script…</p>;
  }
  if (detail.isError || !detail.data) {
    return (
      <div className="px-3.5 pb-3">
        <LoadFailed onRetry={() => void detail.refetch()}>
          {errorMessage(detail.error, 'Couldn’t load this script.')}
        </LoadFailed>
      </div>
    );
  }

  const record = detail.data.script;

  return (
    <div className="flex flex-col gap-3 border-t border-border/60 px-3.5 py-3">
      {record.lastError && <Problem>{record.lastError}</Problem>}

      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Script source</span>
        <pre className="max-h-64 overflow-auto rounded-[10px] border border-border/70 bg-background/80 p-2.5 font-mono text-xs leading-relaxed text-foreground">
          {record.code}
        </pre>
      </div>

      {record.inputExample !== null && (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">Example input</span>
          <pre className="max-h-32 overflow-auto rounded-[10px] border border-border/70 bg-background/80 p-2 font-mono text-xs text-muted-foreground">
            {JSON.stringify(record.inputExample, null, 2)}
          </pre>
        </div>
      )}

      {record.hasState && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">Saved cursor state</span>
            <button
              type="button"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await resetBotRoutineScriptState(botId, record.name);
                  await onMutated();
                  toast.show(`Cleared saved cursor for ${record.name}`);
                })
              }
              className={quietButton}
            >
              <RotateCcw aria-hidden className="mr-1 inline size-3" strokeWidth={1.75} />
              Reset cursor
            </button>
          </div>
          <pre className="max-h-36 overflow-auto rounded-[10px] border border-border/70 bg-background/80 p-2 font-mono text-xs text-muted-foreground">
            {JSON.stringify(record.state, null, 2)}
          </pre>
        </div>
      )}

      {action.problem && <Problem>{action.problem}</Problem>}

      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="font-mono text-[11px] text-muted-foreground">
          {record.sha256.slice(0, 12)}
        </span>
        <button
          type="button"
          disabled={action.busy}
          onClick={() => setConfirmDelete(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-[120ms] hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <Trash2 aria-hidden className="size-3.5" strokeWidth={1.75} />
          Delete script
        </button>
      </div>

      <Confirm
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete “${record.name}”?`}
        confirmLabel="Delete script"
        description="The bot will no longer run this saved script on future turns or schedules."
        onConfirm={async () => {
          const ok = await action.run(async () => {
            await deleteBotRoutineScript(botId, record.name);
            await onMutated();
          });
          if (ok) toast.show(`Deleted routine script ${record.name}`);
        }}
      />
    </div>
  );
}

export function RoutineScriptsSheet({
  bot,
  open,
  onOpenChange,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const query = useQuery({ ...routineScriptsQuery(bot.id), enabled: open });
  const client = useQueryClient();
  const [expanded, setExpanded] = useState<string | null>(null);

  const refresh = async (name?: string) => {
    await client.invalidateQueries({ queryKey: routineScriptsKey(bot.id) });
    if (name) await client.invalidateQueries({ queryKey: routineScriptDetailKey(bot.id, name) });
  };

  return (
    <PanelSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Routine scripts"
      description={`Repeatable code-mode scripts saved for ${bot.name}. Fixed read and filter steps run in a sandboxed script; writes and approvals stay direct.`}
    >
      {query.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading routine scripts…</p>
      ) : query.isError ? (
        <LoadFailed onRetry={() => void query.refetch()}>
          {errorMessage(query.error, 'Couldn’t load routine scripts.')}
        </LoadFailed>
      ) : !query.data || query.data.scripts.length === 0 ? (
        <Empty>
          <FileCode2
            aria-hidden
            className="mx-auto mb-2 size-5 text-muted-foreground"
            strokeWidth={1.75}
          />
          {bot.name} has no saved routine scripts yet. Ask it to turn a recurring check or schedule
          into a repeatable script.
        </Empty>
      ) : (
        <div className="flex flex-col gap-2.5">
          {query.data.scripts.map((script) => {
            const isOpen = expanded === script.name;
            const badge = statusBadge(script.lastStatus);
            return (
              <div
                key={script.name}
                className="overflow-hidden rounded-[12px] border border-border/70 bg-muted/35"
              >
                <button
                  type="button"
                  onClick={() => setExpanded(isOpen ? null : script.name)}
                  className="flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition-colors duration-[120ms] hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none"
                >
                  {isOpen ? (
                    <ChevronDown
                      aria-hidden
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      strokeWidth={1.75}
                    />
                  ) : (
                    <ChevronRight
                      aria-hidden
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      strokeWidth={1.75}
                    />
                  )}
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-sm font-medium text-foreground">
                        {script.name}
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">
                      {script.description}
                    </span>
                    <span className="text-[11px] tabular text-muted-foreground/85">
                      {runSummary(script)}
                    </span>
                  </span>
                </button>
                {isOpen && (
                  <RoutineScriptDetailBody
                    botId={bot.id}
                    script={script}
                    onMutated={async () => {
                      await refresh(script.name);
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </PanelSheet>
  );
}
