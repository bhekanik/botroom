import { ChevronDown, X } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';

export function FilterChip({
  label,
  value,
  onClear,
  children,
  disabled = false,
}: {
  label: string;
  value: ReactNode;
  onClear: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  const on = value !== null;
  return (
    <span className="inline-flex shrink-0 items-center">
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={disabled}
          className={cn(
            buttonVariants({ variant: 'outline' }),
            'rounded-full font-normal',
            on
              ? 'rounded-r-none border-foreground/60 bg-accent'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {on ? (
            <>
              <span className="sr-only">{label}: </span>
              {value}
            </>
          ) : (
            label
          )}
          <ChevronDown aria-hidden className="size-3.5" strokeWidth={1.75} />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="min-w-48 max-w-72">{children}</DropdownMenuContent>
      </DropdownMenu>
      {on && (
        <Button
          aria-label={`Clear ${label.toLowerCase()} filter`}
          onClick={onClear}
          variant="outline"
          size="icon"
          className="-ml-px rounded-l-none rounded-r-full border-foreground/60 bg-accent"
        >
          <X aria-hidden className="size-3.5" strokeWidth={1.75} />
        </Button>
      )}
    </span>
  );
}
