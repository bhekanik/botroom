import { MoreHorizontal, Plus, Search, X } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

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
      <div className="relative flex h-9 min-w-0 flex-1 items-center">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-2.5 size-4 text-muted-foreground"
          strokeWidth={1.75}
        />
        <input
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
          className="h-9 w-full rounded-[10px] border border-border/50 bg-muted/55 pr-8 pl-8 text-sm outline-none placeholder:text-muted-foreground focus:border-ring/60 focus:ring-1 focus:ring-ring/60 dark:bg-muted/60"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onQuery('')}
            className="absolute right-1.5 flex size-6 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={onNew}
        aria-label="New note"
        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-[10px] border border-border/60 bg-muted/55 px-2.5 text-xs font-medium text-foreground transition-colors duration-[120ms] hover:bg-accent dark:bg-muted/60"
      >
        <Plus aria-hidden className="size-3.5" strokeWidth={2} />
        New
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label="Memory actions"
              className="flex size-9 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground aria-expanded:bg-accent"
            >
              <MoreHorizontal className="size-4" strokeWidth={1.75} />
            </button>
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
