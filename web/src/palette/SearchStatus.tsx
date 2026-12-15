import type { useSearchResults } from '@/search';

type Found = ReturnType<typeof useSearchResults>;

function statusText(found: Found, nothing: boolean): string | null {
  if (found.rebuilding) return 'Search is unavailable for a moment; the index is rebuilding.';
  if (found.failed) return 'Search didn’t load. Type again to try once more.';
  if (!nothing) return null;
  if (!found.active) return 'No bots or actions match.';
  return found.waiting ? 'Searching…' : 'Nothing matches that.';
}

export function SearchStatus({ found, nothing }: { found: Found; nothing: boolean }) {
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
