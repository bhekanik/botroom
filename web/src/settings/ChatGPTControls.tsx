import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib';
import type { ChatGPTSignIn } from './use-chatgpt-sign-in';
import { Button } from '@/components/ui/button';

export function ChatGPTControls({
  signIn: { query, data, flow, pending, action, start, cancel, refreshModels },
  onSignOut,
}: {
  signIn: ChatGPTSignIn;
  onSignOut: () => void;
}) {
  if (pending && flow)
    return (
      <Button variant="outline" disabled={!!action.pending} onClick={() => void cancel(flow.id)}>
        Cancel sign-in
      </Button>
    );
  if (!data) {
    if (!query.isError) return null;
    return (
      <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
        Try again
      </Button>
    );
  }
  return (
    <>
      {data.connected && (
        <Button variant="outline" disabled={!!action.pending} onClick={() => void refreshModels()}>
          <RefreshCw
            aria-hidden
            className={cn('size-3.5', action.pending === 'refresh' && 'animate-spin')}
            strokeWidth={1.75}
          />
          {action.pending === 'refresh' ? 'Refreshing…' : 'Refresh'}
        </Button>
      )}
      {data.connected || data.expired ? (
        <>
          <Button
            variant="outline"
            disabled={!!action.pending || flow?.status === 'finishing'}
            onClick={() => void start()}
          >
            Sign in again
          </Button>
          <Button
            variant="destructive"
            disabled={!!action.pending || flow?.status === 'finishing'}
            onClick={onSignOut}
          >
            Sign out
          </Button>
        </>
      ) : (
        <Button
          disabled={!!action.pending || flow?.status === 'finishing'}
          onClick={() => void start()}
        >
          Sign in with ChatGPT
        </Button>
      )}
    </>
  );
}
