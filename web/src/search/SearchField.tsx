import { Search, X } from 'lucide-react';
import { searchFieldRef } from './field-focus';

export function SearchField({
  value,
  onType,
  onClear,
}: {
  value: string;
  onType: (value: string) => void;
  onClear: () => void;
}) {
  return (
    <div className="flex h-11 items-center gap-2.5 rounded-[12px] border border-input px-3.5 focus-within:ring-2 focus-within:ring-ring">
      <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
      <input
        ref={searchFieldRef}
        type="search"
        value={value}
        onChange={(event) => onType(event.target.value)}
        aria-label="Search what you and your bots have said and made"
        placeholder="Search conversations, decisions, work and memory"
        autoComplete="off"
        spellCheck={false}
        maxLength={500}
        className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={onClear}
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X aria-hidden className="size-4" strokeWidth={1.75} />
        </button>
      )}
    </div>
  );
}
