import type { RefObject } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { parentOf, sectionLabel, type SectionId } from '@/routes';
import { SettingsPage } from './SettingsPage';
import { SettingsMenu, type MenuProps } from './SettingsMenu';

export function SettingsNarrow({
  section,
  content,
  onChoose,
  onMenu,
  onClose,
  ...menu
}: MenuProps & {
  section: SectionId | null;
  content: RefObject<HTMLDivElement | null>;
  onMenu: () => void;
  onClose: () => void;
}) {
  const parent = section ? parentOf(section) : null;
  return (
    <>
      <header className="flex min-h-[calc(56px+env(safe-area-inset-top))] shrink-0 items-center gap-1 border-b border-border px-1.5 pt-[env(safe-area-inset-top)]">
        {section ? (
          <button
            type="button"
            onClick={() => (parent ? onChoose(parent) : onMenu())}
            aria-label={parent ? `Back to ${sectionLabel(parent)}` : 'All settings'}
            className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronLeft className="size-5" strokeWidth={1.75} />
          </button>
        ) : (
          <span className="w-11" />
        )}
        <span className="flex-1 text-center text-base font-medium">
          {section ? sectionLabel(section) : 'Settings'}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-5" strokeWidth={1.75} />
        </button>
      </header>
      {section ? (
        <div
          ref={content}
          className="settings-controls min-h-0 flex-1 overflow-y-auto scroll-quiet px-4 pt-5 pb-[calc(env(safe-area-inset-bottom)+24px)]"
        >
          <SettingsPage key={section} id={section} go={onChoose} />
        </div>
      ) : (
        <SettingsMenu {...menu} section={section} onChoose={onChoose} narrow />
      )}
    </>
  );
}
