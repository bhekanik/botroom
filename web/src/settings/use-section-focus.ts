import { useLayoutEffect, useRef } from 'react';
import { topSection, type SectionId, type SettingsParam } from '@/routes';

export function useSectionFocus(
  section: SectionId | null,
  show: (section: SettingsParam) => void,
  open: boolean,
) {
  const content = useRef<HTMLDivElement>(null);
  const sectionNav = useRef<HTMLElement>(null);
  const picked = useRef(false);
  const place = useRef<{ id: SectionId; top: number | null } | null>(null);

  const focusHeading = () => {
    if (content.current) content.current.scrollTop = 0;
    content.current
      ?.querySelector<HTMLElement>('[data-section-title]')
      ?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    if (!open) {
      picked.current = false;
      place.current = null;
      return;
    }
    if (!section && sectionNav.current && place.current) {
      const { id, top } = place.current;
      if (top !== null) sectionNav.current.scrollTop = top;
      sectionNav.current
        .querySelector(`[data-setting="${id}"]`)
        ?.closest('button')
        ?.focus({ preventScroll: top !== null });
      place.current = null;
      return;
    }
    if (!picked.current || !section) return;
    picked.current = false;
    focusHeading();
  }, [section, open]);

  const initialFocus = () =>
    !section
      ? true
      : (content.current?.querySelector<HTMLElement>('[data-section-title]') ??
        sectionNav.current?.querySelector<HTMLElement>('[aria-current="page"]') ??
        true);

  const choose = (id: SectionId) => {
    if (id === section) {
      focusHeading();
      return;
    }
    if (!section && sectionNav.current) place.current = { id, top: sectionNav.current.scrollTop };
    picked.current = true;
    show(id);
  };

  const menu = () => {
    if (!place.current && section) place.current = { id: topSection(section), top: null };
    show('menu');
  };

  return { content, sectionNav, initialFocus, choose, menu };
}
