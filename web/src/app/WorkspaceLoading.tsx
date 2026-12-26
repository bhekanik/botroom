import { useEffect, useEffectEvent, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { ApiError } from '@/data';
import { useLive, useOwnConnectionNotice } from '@/live';
import { CopyErrorDetails } from './CrashPage';
import { Button } from '@/components/ui/button';
import { Empty, EmptyTitle, EmptyDescription } from '@/components/ui/empty';

export function WorkspaceLoading({
  error,
  chat,
  retry,
}: {
  error: ApiError | null;
  chat: boolean;
  retry: () => void;
}) {
  return (
    <main className="flex h-dvh items-center justify-center bg-background" aria-busy={!error}>
      {error ? (
        <LoadError error={error} chat={chat} retry={retry} />
      ) : (
        <p
          role="status"
          className="animate-fade-in text-sm text-muted-foreground [animation-delay:1500ms] [animation-fill-mode:backwards]"
        >
          Opening Botroom…
        </p>
      )}
    </main>
  );
}

function titleOf(error: ApiError, chat: boolean) {
  if (error.network) return 'Can’t reach Botroom';
  return chat ? 'This conversation didn’t load' : 'Botroom didn’t load';
}

function LoadError({ error, chat, retry }: { error: ApiError; chat: boolean; retry: () => void }) {
  const navigate = useNavigate();
  const { status } = useLive();
  useOwnConnectionNotice();
  const again = useEffectEvent(retry);
  const wasAway = useRef(false);
  useEffect(() => {
    if (status !== 'live') wasAway.current = true;
    else if (wasAway.current) again();
  }, [status]);
  return (
    <Empty role="alert" className="gap-3">
      <EmptyTitle>{titleOf(error, chat)}</EmptyTitle>
      <EmptyDescription>
        {error.network
          ? 'Check your connection to the Botroom server. This page opens by itself when Botroom is back.'
          : error.message}
      </EmptyDescription>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={retry} variant="outline">
          Try again
        </Button>
        {chat && !error.network && (
          <Button onClick={() => void navigate({ to: '/' })} variant="outline">
            Go home
          </Button>
        )}
        <CopyErrorDetails error={error} />
      </div>
    </Empty>
  );
}
