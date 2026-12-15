import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib';
import { Switch } from '@/components/ui/switch';
import { Group, Help, Row, fieldClass } from '@/forms';

export type PickerRow = {
  id: string;
  label: string;
  help?: string | null;
  on: boolean;
  disabled?: boolean;
  toggle: (on: boolean) => void;
};

const SHOW_LIMIT = 80;

function PickerRows({ rows }: { rows: PickerRow[] }) {
  const prefix = useId();
  return rows.map((row) => (
    <Row
      key={row.id}
      labelFor={`${prefix}${row.id}`}
      label={<span className="block truncate">{row.label}</span>}
      help={row.help || undefined}
    >
      <Switch
        id={`${prefix}${row.id}`}
        aria-label={`Show ${row.label} in pickers`}
        checked={row.on}
        disabled={row.disabled ?? false}
        onCheckedChange={row.toggle}
      />
    </Row>
  ));
}

export function PickerGroup({
  title,
  shown,
  more,
  moreLabel,
  searchLabel,
  moreControls,
  empty,
  children,
}: {
  title: string;
  shown: PickerRow[];
  more?: PickerRow[];
  moreLabel?: string;
  searchLabel?: string;
  moreControls?: ReactNode;
  empty?: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const searchId = useId();
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (more ?? []).filter((row) =>
    words.every((word) => `${row.label} ${row.help ?? ''}`.toLowerCase().includes(word)),
  );
  return (
    <div className="flex flex-col gap-2">
      <Group title={title}>
        {shown.length ? (
          <PickerRows rows={shown} />
        ) : (
          <Row
            label={
              <span className="text-muted-foreground">
                {empty ?? 'Nothing is shown from here yet.'}
              </span>
            }
          />
        )}
      </Group>
      {more && more.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="flex w-fit items-center gap-1 rounded-[6px] px-1 text-sm text-muted-foreground transition-colors duration-[120ms] hover:text-foreground"
          >
            <ChevronRight
              aria-hidden
              className={cn('size-3.5 transition-transform duration-[120ms]', open && 'rotate-90')}
              strokeWidth={1.75}
            />
            {moreLabel ?? 'Show more'} ({more.length})
          </button>
          {open && (
            <div className="flex flex-col gap-2">
              {moreControls}
              {searchLabel && (
                <div className="px-1">
                  <label htmlFor={searchId} className="sr-only">
                    {searchLabel}
                  </label>
                  <input
                    id={searchId}
                    type="search"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Search by name"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    className={fieldClass}
                  />
                  <p
                    role="status"
                    aria-live="polite"
                    className="mt-1 text-sm text-muted-foreground"
                  >
                    {words.length
                      ? `${found.length} of ${more.length} models`
                      : `${more.length} models`}
                  </p>
                </div>
              )}
              <div className="scroll-quiet max-h-[22rem] overflow-y-auto overscroll-contain rounded-[14px]">
                <Group>
                  {found.length ? (
                    <PickerRows rows={found.slice(0, SHOW_LIMIT)} />
                  ) : (
                    <Row label={<span className="text-muted-foreground">No models match</span>} />
                  )}
                </Group>
              </div>
              {found.length > SHOW_LIMIT && (
                <Help>
                  Showing {SHOW_LIMIT} of {found.length}. Search to narrow the list.
                </Help>
              )}
            </div>
          )}
        </>
      )}
      {children}
    </div>
  );
}
