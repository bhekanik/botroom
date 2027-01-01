import './settings-touch.css';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { cn, useKeyboardViewport } from '@/lib';
import { useWorkspace } from '@/workspace-context';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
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
  const { settingsPage: narrow } = useWorkspace();
  const nav = useSettingsNavigation();
  const param = search.settings;
  const open = !!param;
  const [lastParam, setLastParam] = useState(param);
  if (param && lastParam !== param) setLastParam(param);
  const [query, setQuery] = useState('');
  const viewport = useKeyboardViewport(narrow && (param ?? lastParam) === 'menu', !open);
  useEffect(() => {
    if (open) prefetchAllSettings(client);
  }, [open, client]);
  const dialog = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!open || !node || narrow) return;
    const source = opener?.current;
    if (!source?.isConnected) {
      node.style.removeProperty('transform-origin');
      return;
    }
    const rect = source.getBoundingClientRect();
    const x = rect.left + rect.width / 2 - window.innerWidth / 2;
    const y = rect.top + rect.height / 2 - window.innerHeight / 2;
    node.style.transformOrigin = 'calc(50% + ' + x + 'px) calc(50% + ' + y + 'px)';
  }, [open, narrow, opener]);
  const section = openSection(param ?? lastParam, narrow);
  const { content, sectionNav, initialFocus, choose, menu } = useSectionFocus(
    section,
    nav.show,
    open,
  );

  return (
    <Dialog
      open={open}
      onOpenChangeComplete={(visible) => {
        if (!visible) setQuery('');
      }}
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
        ref={dialog}
        slideFrom={narrow ? 'bottom' : undefined}
        showCloseButton={false}
        style={viewport ? { top: viewport.top, height: viewport.height } : undefined}
        aria-describedby={undefined}
        initialFocus={initialFocus}
        finalFocus={() => (opener?.current?.isConnected ? opener.current : null)}
        className={cn(
          'gap-0 overflow-hidden p-0 text-base',
          narrow
            ? 'settings-fullscreen top-0 left-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col rounded-none sm:max-w-none'
            : 'grid h-[640px] max-h-[calc(100dvh-2rem)] grid-cols-[208px_1fr] sm:max-w-[880px]',
        )}
      >
        <DialogTitle className="sr-only">Settings</DialogTitle>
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
