import type { ApiError } from '@/data';
import { CopyErrorDetails } from './CrashPage';
import { Button } from '@/components/ui/button';
import { Empty, EmptyTitle, EmptyDescription } from '@/components/ui/empty';

export function WorkspaceLoading({ error, retry }: { error: ApiError | null; retry: () => void }) {
  return (
    <div className="flex h-dvh items-center justify-center bg-background" aria-busy="true">
      {error ? (
        <LoadError error={error} retry={retry} />
      ) : (
        <span className="sr-only">Loading Botroom</span>
      )}
    </div>
  );
}

function LoadError({ error, retry }: { error: ApiError; retry: () => void }) {
  return (
    <Empty role="alert" className="gap-3">
      <EmptyTitle>{error.network ? 'Can’t reach Botroom' : 'Botroom didn’t load'}</EmptyTitle>
      <EmptyDescription>
        {error.network
          ? 'Check your connection to the Botroom server, then try again.'
          : error.message}
      </EmptyDescription>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={retry} variant="outline">
          Try again
        </Button>
        <CopyErrorDetails error={error} />
      </div>
    </Empty>
  );
}
