import { Search } from 'lucide-react';
import { CommandGroup, CommandItem } from '@/components/ui/command';
import { ResultBody, ResultFace, resultLabel, type useSearchResults } from '@/search';
import { useWorkspace } from '@/workspace-context';
import { Glyph } from './Glyph';
import { ITEM } from './item-class';

type Found = ReturnType<typeof useSearchResults>;

export type SearchGroupProps = {
  found: Found;
  onOpen: (result: NonNullable<Found['results']>[number]) => void;
  onSeeAll: (query: string) => void;
};

export function SearchGroup({ found, onOpen, onSeeAll }: SearchGroupProps) {
  const { state } = useWorkspace();
  if (!found.active || !found.query) return null;
  const zone = state.settings.timezone ?? 'UTC';
  return (
    <CommandGroup heading="Search">
      {found.results?.map((result) => (
        <CommandItem
          className={`${ITEM} items-start gap-3 py-2`}
          key={result.citation}
          value={`search:${result.citation}`}
          aria-label={resultLabel(result, found.terms, zone)}
          onSelect={() => onOpen(result)}
        >
          <ResultFace botId={result.botId} />
          <ResultBody result={result} terms={found.terms} zone={zone} />
        </CommandItem>
      ))}
      <CommandItem
        className={`${ITEM} gap-3 py-2`}
        value="search:all"
        onSelect={() => onSeeAll(found.query)}
      >
        <Glyph>
          <Search strokeWidth={1.75} />
        </Glyph>
        <span className="min-w-0 flex-1 truncate text-sm">See all results for “{found.query}”</span>
      </CommandItem>
    </CommandGroup>
  );
}
