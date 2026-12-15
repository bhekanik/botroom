import './settings-touch.css';
import { useEffect, useState, type RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { cn, useKeyboardViewport } from '@/lib';
import { useWorkspace } from '@/workspace-context';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { ModalToastViewport } from '@/components';
import { useSettingsNavigation, type SectionId, type SettingsParam } from '@/routes';
import { SettingsNarrow } from './SettingsNarrow';
import { SettingsWide } from './SettingsWide';
import { prefetchAllSettings } from './settings-prefetch';
import { useSectionFocus } from './use-section-focus';

function openSection(param: SettingsParam | undefined, narrow: boolean): SectionId | null {
  if (param === 'menu') return narrow ? null : 'general';
  return param || null;
}

export function SettingsDialog({ opener }: { opener?: RefObject<HTMLElement | null> }) {
  const client = useQueryClient();
  const search = useSearch({ strict: false }) as { settings?: SettingsParam };
  const { narrow } = useWorkspace();
  const nav = useSettingsNavigation();
  const param = search.settings;
  const open = !!param;
  const [query, setQuery] = useState('');
  const viewport = useKeyboardViewport(narrow && param === 'menu');
  useEffect(() => {
    if (open) prefetchAllSettings(client);
    else setQuery('');
  }, [open, client]);
  const section = openSection(param, narrow);
  const { content, sectionNav, initialFocus, choose, menu } = useSectionFocus(
    section,
    nav.show,
    open,
  );

  return (
    <Dialog
      open={!!param}
      onOpenChange={(open, details) => {
        if (!open && details.reason === 'escape-key' && query && (!narrow || !section)) {
          details.cancel();
          setQuery('');
          return;
        }
        if (!open) nav.close();
      }}
    >
      <DialogContent
        showCloseButton={false}
        style={viewport ? { top: viewport.top, height: viewport.height } : undefined}
        aria-describedby={undefined}
        initialFocus={initialFocus}
        finalFocus={() => (opener?.current?.isConnected ? opener.current : true)}
        className={cn(
          'gap-0 overflow-hidden p-0 text-base',
          narrow
            ? 'top-0 left-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col rounded-none sm:max-w-none data-open:zoom-in-100 data-closed:zoom-out-100'
            : 'grid h-[640px] max-h-[calc(100dvh-2rem)] grid-cols-[208px_1fr] sm:max-w-[880px]',
        )}
      >
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <ModalToastViewport />
        {narrow ? (
          <SettingsNarrow
            section={section}
            query={query}
            onQuery={setQuery}
            sectionNav={sectionNav}
            content={content}
            onChoose={choose}
            onMenu={menu}
            onClose={nav.close}
          />
        ) : (
          <SettingsWide
            section={section}
            query={query}
            onQuery={setQuery}
            sectionNav={sectionNav}
            content={content}
            onChoose={choose}
            onClose={nav.close}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
