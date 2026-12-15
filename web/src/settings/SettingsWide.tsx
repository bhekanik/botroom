import type { RefObject } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { parentOf, sectionLabel, type SectionId } from '@/routes';
import { SettingsPage } from './SettingsPage';
import { SettingsMenu, type MenuProps } from './SettingsMenu';

export function SettingsWide({
  section,
  content,
  onChoose,
  onClose,
  ...menu
}: MenuProps & {
  section: SectionId | null;
  content: RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) {
  const parent = section ? parentOf(section) : null;
  return (
    <>
      <div className="settings-controls flex min-h-0 min-w-0 flex-col border-r border-border/70">
        <SettingsMenu {...menu} section={section} onChoose={onChoose} narrow={false} />
      </div>
      <div className="settings-controls relative min-h-0 min-w-0">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="settings-close absolute top-3 right-3 z-20 flex size-8 items-center justify-center rounded-[8px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground"
        >
          <X className="size-4" strokeWidth={1.75} />
        </button>
        <div ref={content} className="h-full overflow-y-auto scroll-quiet px-8 pt-0 pb-10">
          {parent && (
            <button
              type="button"
              onClick={() => onChoose(parent)}
              aria-label={`Back to ${sectionLabel(parent)}`}
              className="-ml-1 mt-4 flex h-7 w-fit items-center gap-0.5 rounded-[6px] pr-1.5 text-sm text-muted-foreground transition-colors duration-[120ms] hover:text-foreground"
            >
              <ChevronLeft aria-hidden className="size-4" strokeWidth={1.75} />
              {sectionLabel(parent)}
            </button>
          )}
          {section && <SettingsPage key={section} id={section} go={onChoose} />}
        </div>
      </div>
    </>
  );
}
