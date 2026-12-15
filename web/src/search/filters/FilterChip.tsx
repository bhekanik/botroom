import { ChevronDown, X } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib';

const CHIP =
  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm outline-none transition-colors duration-[120ms] focus-visible:ring-2 focus-visible:ring-ring';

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
            CHIP,
            on
              ? 'rounded-r-none border-foreground/60 bg-accent text-foreground'
              : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
            disabled && 'opacity-60',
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
        <button
          type="button"
          aria-label={`Clear ${label.toLowerCase()} filter`}
          onClick={onClear}
          className="-ml-px inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-r-full border border-foreground/60 bg-accent text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X aria-hidden className="size-3.5" strokeWidth={1.75} />
        </button>
      )}
    </span>
  );
}
