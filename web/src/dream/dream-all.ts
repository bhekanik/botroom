import { useCallback, useSyncExternalStore } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  newRequestId,
  startDreamAll,
  stopDreamAll,
  type DreamAllItem,
  type DreamAllRun,
} from '@/data';
import { latestChat } from '@/live';
import { useBusyAction as useAction } from '@/forms';
import { useWorkspace } from '@/workspace-context';

const LIVE = new Set(['queued', 'running']);
const own = (table: Record<string, string>, key: string | null): string | undefined =>
  key !== null && Object.hasOwn(table, key) ? table[key] : undefined;

export const runActive = (run: DreamAllRun | null | undefined): boolean =>
  run?.status === 'running';

export function runProgress(run: DreamAllRun): { current: number; total: number } {
  const total = run.items.length;
  const settled = run.items.filter((item) => !LIVE.has(item.status)).length;
  return { current: Math.min(total, settled + 1), total };
}

export type RunCounts = {
  changed: number;
  nothingNew: number;
  skipped: number;
  failed: number;
  notRun: number;
  total: number;
};
function runCounts(run: DreamAllRun): RunCounts {
  const counts = new Map<string, number>();
  for (const { status } of run.items) counts.set(status, (counts.get(status) ?? 0) + 1);
  const count = (status: string) => counts.get(status) ?? 0;
  return {
    changed: count('changed'),
    nothingNew: count('nothing_new'),
    skipped: count('skipped'),
    failed: count('failed') + count('interrupted'),
    notRun: count('not_run') + count('stopped'),
    total: run.items.length,
  };
}

const SKIP_REASONS: Record<string, string> = {
  already_dreaming: 'Already dreaming',
  bot_removed: 'This bot was removed',
  no_conversation: 'No conversation yet',
};
const FAIL_REASONS: Record<string, string> = {
  model_unavailable: 'Dreaming’s model isn’t available. Choose another in Models.',
  blocked_by_policy: 'Blocked by a permission rule',
  could_not_start: 'Couldn’t start',
  bot_removed: 'This bot was removed',
  provider_error: 'The model returned an error',
  provider_length: 'The model’s answer was too long',
  provider_abort: 'The model stopped early',
  invalid_json: 'The model’s answer wasn’t usable',
  invalid_proposal: 'The model’s notes didn’t pass checks',
  deadline: 'Ran out of time',
  publication_error: 'Couldn’t save the notes',
  checkpoint_error: 'Couldn’t record progress',
  source_error: 'Couldn’t read the chats',
  metadata_error: 'Couldn’t finish its closing checks',
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function outcome(item: DreamAllItem): {
  label: string;
  detail: string | null;
  tone: 'muted' | 'normal' | 'bad';
  models?: boolean;
} {
  const summary = item.summary;
  switch (item.status) {
    case 'queued':
      return { label: 'Waiting', detail: null, tone: 'muted' };
    case 'running':
      return { label: 'Dreaming now', detail: null, tone: 'normal' };
    case 'changed': {
      const parts = summary
        ? [
            summary.notes ? plural(summary.notes, 'note') : '',
            summary.resolved ? `${plural(summary.resolved, 'chat')} resolved` : '',
          ].filter(Boolean)
        : [];
      return {
        label: 'Updated',
        detail: parts.join(' · ') || summary?.reason || null,
        tone: 'normal',
      };
    }
    case 'nothing_new':
      return { label: 'Nothing new', detail: null, tone: 'muted' };
    case 'skipped':
      return { label: 'Skipped', detail: own(SKIP_REASONS, item.reason) ?? null, tone: 'muted' };
    case 'failed':
      return {
        label: 'Failed',
        detail:
          own(FAIL_REASONS, item.reason) ??
          (item.reason ? `Reason: ${item.reason.replaceAll('_', ' ')}` : null),
        tone: 'bad',
        models: item.reason === 'model_unavailable',
      };
    case 'stopped':
      return { label: 'Stopped', detail: null, tone: 'muted' };
    case 'interrupted':
      return {
        label: 'Interrupted',
        detail: 'Botroom restarted during this bot’s turn.',
        tone: 'bad',
      };
    case 'not_run':
      return {
        label: 'Not run',
        detail:
          item.reason === 'restart' ? 'Botroom restarted first.' : 'The run was stopped first.',
        tone: 'muted',
      };
    default:
      return { label: item.status.replaceAll('_', ' '), detail: null, tone: 'muted' };
  }
}

export function runHeadline(run: DreamAllRun): string {
  const c = runCounts(run);
  if (run.status === 'running') {
    const { current, total } = runProgress(run);
    return `Dreaming ${current} of ${total}`;
  }
  const head =
    run.status === 'stopped' ? 'Stopped' : run.status === 'interrupted' ? 'Interrupted' : 'Dreamed';
  const parts = [
    `${c.changed} updated`,
    ...(c.nothingNew ? [`${c.nothingNew} had nothing new`] : []),
    ...(c.skipped ? [`${c.skipped} skipped`] : []),
    ...(c.failed ? [`${c.failed} failed`] : []),
    ...(c.notRun ? [`${c.notRun} not run`] : []),
  ];
  return `${head} · ${parts.join(' · ')}`;
}

export function runBrief(run: DreamAllRun): string {
  const c = runCounts(run),
    bad = c.failed ? ` · ${c.failed} failed` : '';
  if (run.status === 'stopped') return 'Dreaming stopped';
  if (run.status === 'interrupted') return 'Dreaming interrupted';
  return `Dreamed ${c.total} bots${bad}`;
}

const SUMMARY_MS = 24 * 60 * 60 * 1000;
export function summaryUntil(run: DreamAllRun): number | null {
  if (runActive(run)) return null;
  return (run.finished ?? run.created ?? 0) + SUMMARY_MS;
}

const SEEN_KEY = 'botroom.dream-all.seen';
export function seenRun(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}
export function markSeen(id: string) {
  try {
    localStorage.setItem(SEEN_KEY, id);
  } catch {}
}

let summaryOpen = false;
const listeners = new Set<() => void>();
export function setSummaryOpen(next: boolean) {
  if (summaryOpen !== next) {
    summaryOpen = next;
    for (const listener of listeners) listener();
  }
}
export function useSummaryOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => summaryOpen,
    () => false,
  );
}

export function useDreamAll() {
  const { state, refresh } = useWorkspace();
  const run = state.dreamAll?.run ?? null;
  const action = useAction();
  const start = useCallback(
    () =>
      action.run(async () => {
        await startDreamAll(newRequestId()).catch((reason) => {
          void refresh().catch(() => {});
          throw reason;
        });
        await refresh();
      }),
    [action, refresh],
  );
  const stop = useCallback(
    () =>
      action.run(async () => {
        if (run)
          await stopDreamAll(run.id).catch((reason) => {
            void refresh().catch(() => {});
            throw reason;
          });
        await refresh();
      }),
    [action, refresh, run],
  );
  return {
    run,
    active: runActive(run),
    nightly: state.dreamAll?.nightly ?? null,
    busy: action.busy,
    problem: action.problem,
    start,
    stop,
  };
}

export function useOpenReport() {
  const { state } = useWorkspace();
  const navigate = useNavigate();
  return useCallback(
    (botId: string, chatId: string | null) => {
      const chat =
        chatId && state.chats.some((c) => c.id === chatId && c.botId === botId)
          ? chatId
          : (latestChat(state, botId)?.id ?? null);
      void navigate(
        chat
          ? {
              to: '/b/$botId/c/$chatId',
              params: { botId, chatId: chat },
              search: { panel: 'memory' },
            }
          : { to: '/b/$botId', params: { botId }, search: { panel: 'memory' } },
      );
    },
    [navigate, state],
  );
}
