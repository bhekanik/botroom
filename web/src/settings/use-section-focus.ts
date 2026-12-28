import { useLayoutEffect, useRef } from 'react';
import { parentOf, sectionLabel, topSection, type SectionId, type SettingsParam } from '@/routes';

export function useSectionFocus(
  section: SectionId | null,
  show: (section: SettingsParam) => void,
  open: boolean,
) {
  const content = useRef<HTMLDivElement>(null);
  const sectionNav = useRef<HTMLElement>(null);
  const picked = useRef(false);
  const fromPage = useRef<{ child: SectionId; top: number } | null>(null);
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
      fromPage.current = null;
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
    const origin = fromPage.current;
    if (origin && origin.child !== section) {
      fromPage.current = null;
      if (section === parentOf(origin.child) && content.current) {
        const label = sectionLabel(origin.child);
        const row = Array.from(content.current.querySelectorAll('button [data-slot="item-title"]'))
          .find((title) => title.textContent === label)
          ?.closest('button');
        if (row) {
          picked.current = false;
          content.current.scrollTop = origin.top;
          row.focus({ preventScroll: true });
          return;
        }
      }
    }
    if (!picked.current || !section) return;
    picked.current = false;
    focusHeading();
  }, [section, open]);

  const initialFocus = () =>
    !section
      ? null
      : (content.current?.querySelector<HTMLElement>('[data-section-title]') ??
        sectionNav.current?.querySelector<HTMLElement>('[aria-current="page"]') ??
        null);

  const choose = (id: SectionId) => {
    if (id === section) {
      focusHeading();
      return;
    }
    if (!section && sectionNav.current) place.current = { id, top: sectionNav.current.scrollTop };
    if (section && parentOf(id) === section && content.current) {
      fromPage.current = { child: id, top: content.current.scrollTop };
    }
    picked.current = true;
    show(id);
  };

  const menu = () => {
    fromPage.current = null;
    if (!place.current && section) place.current = { id: topSection(section), top: null };
    show('menu');
  };

  return { content, sectionNav, initialFocus, choose, menu };
}
