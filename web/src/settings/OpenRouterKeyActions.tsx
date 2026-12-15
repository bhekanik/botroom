import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib';
import { refreshOpenRouter, type OpenRouterSettings } from '@/data';
import { destructiveButton, primaryButton, quietButton } from '@/forms';
import { type OpenRouterAction as Action, type OpenRouterApply as Apply } from './use-openrouter';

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
      <button
        type="button"
        className={primaryButton}
        disabled={busy || !data.storage}
        onClick={onEdit}
      >
        Add your key
      </button>
    );
  return (
    <>
      {data.readable && (
        <button
          type="button"
          className={quietButton}
          disabled={busy}
          onClick={() => void action.run('refresh', () => apply(refreshOpenRouter))}
        >
          <RefreshCw
            aria-hidden
            className={cn('size-3.5', action.pending === 'refresh' && 'animate-spin')}
            strokeWidth={1.75}
          />
          {action.pending === 'refresh' ? 'Refreshing…' : 'Refresh list'}
        </button>
      )}
      <button type="button" className={quietButton} disabled={busy} onClick={onEdit}>
        Replace
      </button>
      <button type="button" className={destructiveButton} disabled={busy} onClick={onRemove}>
        Remove
      </button>
    </>
  );
}
