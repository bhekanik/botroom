import { MoreHorizontal, Plus, Search, X } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';

export function MemoryToolbar({
  query,
  onQuery,
  onNew,
  onRestore,
  onExport,
  onRebuild,
}: {
  query: string;
  onQuery: (query: string) => void;
  onNew: () => void;
  onRestore: () => void;
  onExport: () => void;
  onRebuild: () => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <InputGroup className="w-auto flex-1">
        <InputGroupAddon>
          <Search aria-hidden strokeWidth={1.75} />
        </InputGroupAddon>
        <InputGroupInput
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          maxLength={500}
          placeholder="Search notes, tags or links"
          aria-label="Search notes"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.stopPropagation();
              onQuery('');
            }
          }}
        />
        {query && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => onQuery('')}>
              <X strokeWidth={1.75} />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
      <Button onClick={onNew} aria-label="New note" variant="outline" size="lg" className="px-3">
        <Plus aria-hidden className="size-3.5" strokeWidth={2} />
        New
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button aria-label="Memory actions" variant="ghost" size="icon-lg">
              <MoreHorizontal className="size-4" strokeWidth={1.75} />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem onClick={onExport}>Export notes</DropdownMenuItem>
          <DropdownMenuItem onClick={onRebuild}>Rebuild index</DropdownMenuItem>
          <DropdownMenuItem onClick={onRestore}>Restore…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
