import { useRef, type RefObject, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import { Group, LinkRow } from '@/forms';
import { cn } from '@/lib';
import { topSection, type SectionId } from '@/routes';
import { prefetchSettingsSection } from './settings-prefetch';
import { menuGroups, settingsResults, type MenuSection } from './settings-menu';

export type MenuProps = {
  sectionNav: RefObject<HTMLElement | null>;
  onChoose: (section: SectionId) => void;
  query: string;
  onQuery: (value: string) => void;
};

function MenuRow({
  section,
  help,
  narrow,
  current,
  onChoose,
}: {
  section: MenuSection;
  help?: string;
  narrow: boolean;
  current: SectionId | null;
  onChoose: MenuProps['onChoose'];
}) {
  const client = useQueryClient();
  const warm = () => prefetchSettingsSection(client, section.id);
  const pick = () => onChoose(section.id);
  const icon = <section.icon aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />;
  if (narrow)
    return (
      <LinkRow
        onIntent={warm}
        onClick={pick}
        label={
          <span data-setting={section.id} className="flex items-center gap-3">
            <span className="text-muted-foreground">{icon}</span>
            {section.label}
          </span>
        }
        help={help && <span className="block pl-7">{help}</span>}
      />
    );
  return (
    <button
      type="button"
      onPointerEnter={warm}
      onPointerDown={warm}
      onFocus={warm}
      onClick={pick}
      aria-current={section.id === current ? 'page' : undefined}
      className={cn(
        'flex w-full min-h-8 shrink-0 items-center gap-2.5 rounded-[8px] px-2.5 py-1 text-left text-base transition-colors duration-[120ms]',
        section.id === current
          ? 'bg-accent text-foreground'
          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
      )}
    >
      {icon}
      <span>
        {section.label}
        {help && <span className="block text-xs text-muted-foreground">{help}</span>}
      </span>
    </button>
  );
}

function MenuItems({
  narrow,
  current,
  results,
  onChoose,
}: {
  narrow: boolean;
  current: SectionId | null;
  results: ReturnType<typeof settingsResults>;
  onChoose: MenuProps['onChoose'];
}) {
  if (results) {
    const rows = results.map(({ section, help }) => (
      <MenuRow
        key={section.id}
        section={section}
        narrow={narrow}
        current={current}
        onChoose={onChoose}
        help={help}
      />
    ));
    if (!rows.length)
      return (
        <p className="px-2 py-4 text-center text-sm text-muted-foreground">No matching settings</p>
      );
    return narrow ? <Group className="shrink-0">{rows}</Group> : rows;
  }
  return menuGroups.map(({ title, rows }) => {
    const items = rows.map(({ section, help }) => (
      <MenuRow
        key={section.id}
        section={section}
        narrow={narrow}
        current={current}
        onChoose={onChoose}
        help={narrow ? help : undefined}
      />
    ));
    return (
      <div className="shrink-0" key={title}>
        <h3
          className={cn(
            'font-medium text-muted-foreground',
            narrow ? 'mb-2 px-1 text-sm' : 'mb-1 px-2.5 text-xs',
          )}
        >
          {title}
        </h3>
        {narrow ? (
          <Group className="[&_button]:py-[8.5px]">{items}</Group>
        ) : (
          <div className="flex flex-col gap-0.5">{items}</div>
        )}
      </div>
    );
  });
}

function SearchField({
  sectionNav,
  onChoose,
  query,
  onQuery,
  results,
  narrow,
}: MenuProps & { results: ReturnType<typeof settingsResults>; narrow: boolean }) {
  const field = useRef<HTMLInputElement>(null);
  const update = (value: string) => {
    if (sectionNav.current) sectionNav.current.scrollTop = 0;
    onQuery(value);
  };
  const handleKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' && results?.[0]) {
      event.preventDefault();
      onChoose(results[0].section.id);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      sectionNav.current?.querySelector('button')?.focus();
    }
  };
  return (
    <div
      className={
        narrow
          ? 'shrink-0 border-t border-border px-4 pt-2.5 pb-[max(12px,env(safe-area-inset-bottom))]'
          : 'shrink-0 px-2.5 pt-[13px] pb-5'
      }
    >
      <div
        className={cn(
          'relative flex items-center rounded-[10px] bg-muted focus-within:ring-2 focus-within:ring-ring',
          narrow ? 'h-11' : 'settings-search h-[34px]',
        )}
      >
        <Search
          className="pointer-events-none absolute left-3 size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
          aria-hidden
        />
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          aria-label="Search settings"
          placeholder="Search settings"
          autoComplete="off"
          ref={field}
          value={query}
          onChange={(e) => update(e.target.value)}
          onKeyDown={handleKey}
          className={cn(
            'h-full w-full min-w-0 rounded-[10px] bg-transparent pl-9 outline-none placeholder:text-muted-foreground',
            narrow ? 'text-[16px]' : 'text-base',
            query ? (narrow ? 'pr-11' : 'pr-8') : 'pr-1',
          )}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            className={cn(
              'absolute right-0 flex shrink-0 items-center justify-center rounded-[8px] text-muted-foreground hover:text-foreground',
              narrow ? 'size-11' : 'size-8',
            )}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              update('');
              field.current?.focus();
            }}
          >
            <X aria-hidden className="size-4" />
          </button>
        )}
      </div>
      <span className="sr-only" role="status">
        {results &&
          (results.length === 1 ? '1 matching setting' : `${results.length} matching settings`)}
      </span>
    </div>
  );
}

export function SettingsMenu({
  sectionNav,
  onChoose,
  query,
  onQuery,
  section,
  narrow,
}: MenuProps & { section: SectionId | null; narrow: boolean }) {
  const results = settingsResults(query);
  const current = section && !results ? topSection(section) : section;
  const filter = (
    <SearchField
      sectionNav={sectionNav}
      query={query}
      onQuery={onQuery}
      onChoose={onChoose}
      results={results}
      narrow={narrow}
    />
  );
  return (
    <>
      {!narrow && filter}
      <nav
        ref={sectionNav}
        aria-label="Settings sections"
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain scroll-quiet',
          narrow ? 'gap-[18px] px-4 py-4' : 'gap-4 px-2.5 pb-2.5',
        )}
      >
        <MenuItems narrow={narrow} current={current} results={results} onChoose={onChoose} />
      </nav>
      {narrow && filter}
    </>
  );
}
