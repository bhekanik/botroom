import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib';
import { refreshOpenRouter, type OpenRouterSettings } from '@/data';
import { type OpenRouterAction as Action, type OpenRouterApply as Apply } from './use-openrouter';
import { Button } from '@/components/ui/button';

export function OpenRouterKeyActions({
  data,
  action,
  apply,
  onEdit,
  onRemove,
}: {
  data: OpenRouterSettings;
  action: Action;
  apply: Apply;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const busy = !!action.pending;
  if (!data.connected)
    return data.usingHouseholdKey ? null : (
      <Button disabled={busy || !data.storage} onClick={onEdit}>
        Add your key
      </Button>
    );
  return (
    <>
      {data.readable && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => void action.run('refresh', () => apply(refreshOpenRouter))}
        >
          <RefreshCw
            aria-hidden
            className={cn('size-3.5', action.pending === 'refresh' && 'animate-spin')}
            strokeWidth={1.75}
          />
          {action.pending === 'refresh' ? 'Refreshing…' : 'Refresh list'}
        </Button>
      )}
      <Button variant="outline" disabled={busy} onClick={onEdit}>
        Replace
      </Button>
      <Button variant="destructive" disabled={busy} onClick={onRemove}>
        Remove
      </Button>
    </>
  );
}
