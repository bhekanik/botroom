import { Link } from '@tanstack/react-router';
import { ChevronLeft } from 'lucide-react';
import { useWorkspace } from '@/workspace-context';
import { cn } from '@/lib';
import { buttonVariants } from '@/components/ui/button-variants';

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
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'icon-lg' }),
            'absolute left-2 size-11 rounded-full',
          )}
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
