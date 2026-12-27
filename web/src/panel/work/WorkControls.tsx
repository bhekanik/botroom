import { useRef, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import {
  ApiError,
  controlWorkItem,
  createOptimistic,
  errorMessage,
  useOptimistic,
  type OptimisticEntry,
  type WorkItem,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import { setConfirmedWork } from './confirmed-work';
import { FieldError } from '@/components/ui/field';

type Command = {
  action: 'pause' | 'resume';
  operationId: string;
  expectedRevision: number;
  refused: boolean;
};
const controls = createOptimistic<Command>();
const refreshProblems = new Map<string, string>();
let refreshProblemsSnapshot: ReadonlyMap<string, string> = new Map();
const refreshListeners = new Set<() => void>();
const publishRefreshProblems = () => {
  refreshProblemsSnapshot = new Map(refreshProblems);
  for (const listener of refreshListeners) listener();
};
const setRefreshProblemFor = (key: string, message: string | null) => {
  if (message === null) refreshProblems.delete(key);
  else refreshProblems.set(key, message);
  publishRefreshProblems();
};
const subscribeRefreshProblems = (listener: () => void) => {
  refreshListeners.add(listener);
  return () => {
    refreshListeners.delete(listener);
  };
};
const getRefreshProblems = () => refreshProblemsSnapshot;

function controlLabel(entry: OptimisticEntry<Command> | undefined, status: WorkItem['status']) {
  if (entry?.phase === 'failed') return `Retry ${entry.payload.action}`;
  if (entry?.phase === 'pending')
    return entry.payload.action === 'pause' ? 'Requesting pause…' : 'Requesting resume…';
  if (status === 'pausing') return 'Pausing…';
  return status === 'paused' ? 'Resume' : 'Pause';
}

export function WorkControls({ item }: { item: WorkItem }) {
  const { refresh, chatId } = useWorkspace();
  const key = `${chatId}:${item.id}`;
  const entry = useOptimistic(controls).get(key);
  const refreshProblem = useSyncExternalStore(
    subscribeRefreshProblems,
    getRefreshProblems,
    getRefreshProblems,
  ).get(key);
  const active = useRef(false);
  const paused = item.status === 'paused';
  const pausing = item.status === 'pausing';
  const action = paused ? 'resume' : 'pause';
  const pending = entry?.phase === 'pending';
  const refused = entry?.phase === 'failed' && entry.payload.refused;
  const failed = entry?.phase === 'failed';
  const showReload = failed || refreshProblem !== undefined;
  const dispatch = (command: Command) => {
    if (!chatId) return;
    controls.run(
      key,
      command,
      async () => {
        active.current = true;
        try {
          const result = await controlWorkItem(item.id, command.action, {
            operationId: command.operationId,
            expectedRevision: command.expectedRevision,
          });
          setConfirmedWork(item.id, result.item);
          try {
            await refresh(chatId);
            setRefreshProblemFor(key, null);
          } catch {
            setRefreshProblemFor(
              key,
              'The server confirmed the change. Reload to update the rest of the workspace.',
            );
          }
        } finally {
          active.current = false;
        }
      },
      {
        failure: (error) => {
          command.refused = error instanceof ApiError && error.outcome === 'not_accepted';
          return errorMessage(
            error,
            'Could not confirm this change. Retry the same request to check.',
          );
        },
      },
    );
  };
  const send = () => {
    if (
      !chatId ||
      active.current ||
      pending ||
      refused ||
      (pausing && !(entry?.phase === 'failed' && entry.payload.action === 'pause'))
    )
      return;
    if (entry?.phase === 'failed') {
      dispatch(entry.payload);
      return;
    }
    dispatch({
      action,
      operationId: crypto.randomUUID(),
      expectedRevision: item.revision ?? 0,
      refused: false,
    });
  };
  const label = controlLabel(entry, item.status);
  return (
    <div className="flex flex-col items-start gap-2 pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          className="min-h-11"
          aria-label={`${label} ${item.title}`}
          aria-disabled={pending || refused || (pausing && entry?.phase !== 'failed')}
          onClick={(event) => {
            if (event.detail <= 1) send();
          }}
        >
          {label}
        </Button>
        <span className="text-xs text-muted-foreground">
          {paused
            ? 'Automatic checks are paused until you resume.'
            : 'Stops automatic checks until you resume.'}
        </span>
      </div>
      {pending && (
        <p role="status" className="text-sm text-muted-foreground">
          Waiting for the server to confirm {entry.payload.action}.
        </p>
      )}
      {pausing && (
        <p role="status" className="text-sm text-muted-foreground">
          Waiting for this work to stop. Resume is available after it pauses.
        </p>
      )}
      {item.pauseProblem && (
        <p role="status" className="text-sm text-muted-foreground">
          {item.pauseProblem}
        </p>
      )}
      {entry?.phase === 'failed' && <FieldError>{entry.reason}</FieldError>}
      {showReload && (
        <Button
          variant="ghost"
          className="min-h-11"
          onClick={async () => {
            if (!chatId || active.current) return;
            const failedOperationId = failed ? entry.payload.operationId : null;
            active.current = true;
            try {
              await refresh(chatId);
              if (failedOperationId && controls.get(key)?.payload.operationId === failedOperationId)
                controls.dismiss(key);
              setRefreshProblemFor(key, null);
            } catch {
              setRefreshProblemFor(key, 'Could not reload work. Try Reload work again.');
            } finally {
              active.current = false;
            }
          }}
        >
          Reload work
        </Button>
      )}
      {refreshProblem && (
        <p role="status" className="text-sm text-muted-foreground">
          {refreshProblem}
        </p>
      )}
    </div>
  );
}
