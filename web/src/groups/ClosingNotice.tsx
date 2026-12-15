import { useState } from 'react';
import { Archive, X } from 'lucide-react';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import { errorMessage, groupActions, type Group } from '@/data';
import { closingWords } from './closing-words';

const dismissKey = (groupId: string) => `botroom.group.notice.${groupId}`;
const today = () => new Date().toDateString();
function dismissedToday(groupId: string): boolean {
  try {
    return localStorage.getItem(dismissKey(groupId)) === today();
  } catch {
    return false;
  }
}

export function ClosingNotice({ group }: { group: Group }) {
  const { state, refresh } = useWorkspace();
  const toast = useToast();
  const [hidden, setHidden] = useState(() => dismissedToday(group.id));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const act = async (work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      await work();
      await refresh();
      toast.show(done);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const soleBot =
    group.bots.length === 1 ? state.bots.find((b) => b.id === group.bots[0])?.name : undefined;
  const words = closingWords(group, soleBot, hidden);
  if (!words) return null;
  const remedy =
    words.remedy === 'restore'
      ? {
          label: 'Restore',
          busyLabel: 'Restoring…',
          work: () => groupActions.restore(group.id),
          done: 'Group restored',
        }
      : {
          label: 'Keep it',
          busyLabel: 'Keeping…',
          work: () => groupActions.settings(group.id, { persistent: true }),
          done: 'This group is kept',
        };
  const dismissible = !group.archived;
  return (
    <div className="absolute inset-x-0 top-16 z-10 flex justify-center px-4">
      <div
        role="status"
        className="flex min-h-10 max-w-[720px] flex-1 items-center gap-3 rounded-[12px] border border-border bg-card py-1.5 pr-1.5 pl-3.5 shadow-float"
      >
        <Archive aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <span className="min-w-0 flex-1 text-sm text-foreground">
          {words.text}
          {problem && (
            <span role="alert" className="block text-destructive">
              {problem}
            </span>
          )}
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={() => void act(remedy.work, remedy.done)}
          className="h-7 shrink-0 rounded-[8px] bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-60"
        >
          {busy ? remedy.busyLabel : remedy.label}
        </button>
        {dismissible && (
          <button
            type="button"
            aria-label="Dismiss until tomorrow"
            onClick={() => {
              setHidden(true);
              try {
                localStorage.setItem(dismissKey(group.id), today());
              } catch {}
            }}
            className="flex size-7 shrink-0 items-center justify-center rounded-[8px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        )}
      </div>
    </div>
  );
}
