import type { ApiError } from '@/data';
import { CopyErrorDetails } from './CrashPage';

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
    <div role="alert" className="flex max-w-sm flex-col items-center gap-3 text-center">
      <p className="text-base font-medium">
        {error.network ? 'Can’t reach Botroom' : 'Botroom didn’t load'}
      </p>
      <p className="text-sm text-muted-foreground">
        {error.network
          ? 'Check your connection to the Botroom server, then try again.'
          : error.message}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onClick={retry}
          className="h-8 rounded-md border px-3 text-sm transition-colors duration-[120ms] hover:bg-accent"
        >
          Try again
        </button>
        <CopyErrorDetails
          error={error}
          className="h-8 rounded-md border px-3 text-sm transition-colors duration-[120ms] hover:bg-accent"
        />
      </div>
    </div>
  );
}
