import type { RefObject } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { parentOf, sectionLabel, type SectionId } from '@/routes';
import { SettingsPage } from './SettingsPage';
import { SettingsMenu, type MenuProps } from './SettingsMenu';
import { Button } from '@/components/ui/button';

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
        <Button
          onClick={onClose}
          aria-label="Close settings"
          variant="ghost"
          size="icon"
          className="settings-close absolute top-3 right-3 z-20"
        >
          <X className="size-4" strokeWidth={1.75} />
        </Button>
        <div ref={content} className="h-full overflow-y-auto scroll-quiet px-8 pt-0 pb-10">
          {parent && (
            <Button
              onClick={() => onChoose(parent)}
              aria-label={`Back to ${sectionLabel(parent)}`}
              variant="quiet"
              className="-ml-1 mt-4 h-7 w-fit gap-0.5 pr-1.5"
            >
              <ChevronLeft aria-hidden className="size-4" strokeWidth={1.75} />
              {sectionLabel(parent)}
            </Button>
          )}
          {section && <SettingsPage key={section} id={section} go={onChoose} />}
        </div>
      </div>
    </>
  );
}
