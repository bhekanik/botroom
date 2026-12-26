import { Button } from '@/components/ui/button';
import type { useSearchResults } from '@/search';

type Found = ReturnType<typeof useSearchResults>;

function statusText(found: Found, nothing: boolean): string | null {
  if (found.rebuilding) return 'Search is unavailable for a moment; the index is rebuilding.';
  if (!nothing) return null;
  if (!found.active) return 'No bots or actions match.';
  return found.waiting ? 'Searching…' : 'Nothing matches that.';
}

export function SearchStatus({ found, nothing }: { found: Found; nothing: boolean }) {
  if (found.failed && !found.rebuilding)
    return (
      <div role="alert" className="flex flex-col items-center gap-2 px-6 py-6 text-sm max-md:py-3">
        <p className="text-muted-foreground">Search didn’t load.</p>
        <Button onClick={found.retry} variant="outline" size="sm">
          Try again
        </Button>
      </div>
    );
  const text = statusText(found, nothing);
  return text ? (
    <p
      role="status"
      className="px-6 py-6 text-center text-sm text-muted-foreground max-md:overflow-y-auto max-md:py-3"
    >
      {text}
    </p>
  ) : null;
}
