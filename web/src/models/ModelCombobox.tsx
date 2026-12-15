import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { entryTitle, type ModelEntry } from './model-entries';
import { modelList } from './model-list-surface';

export type ModelSpecial = { value: string; label: string; detail?: string };

const ModelListSurface = modelList.Component;
const NO_SPECIALS: readonly ModelSpecial[] = [];

type Props = {
  label: string;
  entries: readonly ModelEntry[];
  specials?: readonly ModelSpecial[];
  value: string | null;
  onSelect: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  triggerContent?: ReactNode;
  triggerClassName?: string;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  note?: ReactNode;
  footer?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  anchorOnly?: boolean;
  className?: string;
};

export function ModelCombobox({
  label,
  entries,
  specials = NO_SPECIALS,
  value,
  onSelect,
  disabled,
  placeholder = 'Choose a model',
  triggerContent,
  triggerClassName,
  side = 'bottom',
  align = 'end',
  note,
  footer,
  open: controlled,
  onOpenChange,
  anchorOnly,
  className,
}: Props) {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const setOpen = (next: boolean) => {
    setOwn(next);
    onOpenChange?.(next);
  };
  const chosen = useRef(false);
  useEffect(() => {
    if (open) chosen.current = false;
  }, [open]);

  const selected = value === null ? null : (entries.find((e) => e.value === value) ?? null);
  const special = value === null ? null : (specials.find((s) => s.value === value) ?? null);

  const choose = (picked: string) => {
    if (chosen.current) return;
    chosen.current = true;
    setOpen(false);
    if (picked !== value) onSelect(picked);
  };

  const name = selected?.label ?? special?.label ?? placeholder;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!disabled) setOpen(next);
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={disabled}
            {...(anchorOnly ? { 'aria-hidden': true, tabIndex: -1 } : {})}
            {...(triggerContent ? {} : { 'aria-label': label, role: 'combobox' })}
            aria-haspopup="listbox"
            title={selected ? entryTitle(selected) : undefined}
            className={cn(
              'flex h-8 min-w-0 max-w-[260px] items-center gap-1.5 rounded-lg px-2 text-sm text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-accent',
              triggerClassName,
            )}
          >
            {triggerContent ?? (
              <>
                <span className={cn('truncate', !selected && !special && 'text-muted-foreground')}>
                  {name}
                </span>
                {selected && (
                  <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
                    {selected.providerName}
                  </span>
                )}
                <ChevronDown aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
              </>
            )}
          </button>
        }
      />
      <PopoverContent
        side={side}
        align={align}
        sideOffset={6}
        className={cn('w-[min(26rem,calc(100vw-2rem))] gap-0 p-0', className)}
      >
        <ModelListSurface
          label={label}
          entries={entries}
          specials={specials}
          value={value}
          onChoose={choose}
          note={note}
          footer={footer}
        />
      </PopoverContent>
    </Popover>
  );
}
