import { Link } from '@tanstack/react-router';
import { ChevronLeft } from 'lucide-react';
import { useWorkspace } from '@/workspace-context';
import { cn } from '@/lib';

export function SearchHeader() {
  const { narrow } = useWorkspace();
  return (
    <header
      className={cn(
        'relative flex h-16 shrink-0 items-center px-4 pt-[env(safe-area-inset-top)]',
        narrow ? 'justify-center border-b border-border' : 'sm:px-6',
      )}
    >
      {narrow && (
        <Link
          to="/"
          aria-label="All bots"
          className="absolute left-2 flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <ChevronLeft className="size-5" strokeWidth={1.75} />
        </Link>
      )}
      <div
        className={cn(
          'flex w-full items-baseline gap-2',
          !narrow && 'mx-auto max-w-[720px] px-3',
          narrow && 'justify-center',
        )}
      >
        <h1 id="search-heading" className="text-lg font-semibold tracking-tight">
          Search
        </h1>
      </div>
    </header>
  );
}
