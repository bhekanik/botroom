import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib';
import { destructiveButton, primaryButton, quietButton } from '@/forms';
import type { ChatGPTSignIn } from './use-chatgpt-sign-in';

export function ChatGPTControls({
  signIn: { query, data, flow, pending, action, start, cancel, refreshModels },
  onSignOut,
}: {
  signIn: ChatGPTSignIn;
  onSignOut: () => void;
}) {
  if (pending && flow)
    return (
      <button
        type="button"
        className={quietButton}
        disabled={!!action.pending}
        onClick={() => void cancel(flow.id)}
      >
        Cancel sign-in
      </button>
    );
  if (!data) {
    if (!query.isError) return null;
    return (
      <button
        type="button"
        className={quietButton}
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        Try again
      </button>
    );
  }
  return (
    <>
      {data.connected && (
        <button
          type="button"
          className={quietButton}
          disabled={!!action.pending}
          onClick={() => void refreshModels()}
        >
          <RefreshCw
            aria-hidden
            className={cn('size-3.5', action.pending === 'refresh' && 'animate-spin')}
            strokeWidth={1.75}
          />
          {action.pending === 'refresh' ? 'Refreshing…' : 'Refresh'}
        </button>
      )}
      {data.connected || data.expired ? (
        <>
          <button
            type="button"
            className={quietButton}
            disabled={!!action.pending || flow?.status === 'finishing'}
            onClick={() => void start()}
          >
            Sign in again
          </button>
          <button
            type="button"
            className={destructiveButton}
            disabled={!!action.pending || flow?.status === 'finishing'}
            onClick={onSignOut}
          >
            Sign out
          </button>
        </>
      ) : (
        <button
          type="button"
          className={primaryButton}
          disabled={!!action.pending || flow?.status === 'finishing'}
          onClick={() => void start()}
        >
          Sign in with ChatGPT
        </button>
      )}
    </>
  );
}
