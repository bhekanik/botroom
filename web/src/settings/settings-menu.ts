import { matches, terms } from '@/palette';
import { SECTIONS, TOP_SECTIONS, sectionPath, sectionLabel } from '@/routes';

export type MenuSection = (typeof SECTIONS)[number];
type RootId = Exclude<MenuSection, { parent: string }>['id'];

function row(id: RootId, help: string) {
  const section = TOP_SECTIONS.find((item) => item.id === id);
  if (!section) throw new Error(`Unknown settings section ${id}`);
  return { section, help };
}

export const menuGroups = [
  {
    title: 'Personal',
    rows: [
      row('account', 'Sign-in, passkeys and devices'),
      row('about', 'What your bots know about you'),
      row('people', 'Names and relationships'),
    ],
  },
  {
    title: 'App and bots',
    rows: [
      row('general', 'Appearance, notifications and time zone'),
      row('tools', 'Apps, voice, phone and web search'),
      row('models', 'Providers and default models'),
      row('computers', 'Pair a computer or change its access'),
    ],
  },
  {
    title: 'Access and spending',
    rows: [row('safety', 'Permissions, keys and passwords'), row('usage', 'Costs and budgets')],
  },
];

const topRows = menuGroups.flatMap((group) => group.rows);

function searchResult(section: MenuSection, words: string[]) {
  const path = sectionPath(section.id);
  const keywords = 'keywords' in section ? section.keywords : [];
  const help =
    'parent' in section
      ? sectionLabel(section.parent)
      : topRows.find((row) => row.section.id === section.id)?.help;
  if (!matches([path, help ?? '', ...keywords], words)) return [];
  const rank =
    section.label.toLowerCase() === words.join(' ')
      ? 0
      : matches([section.label], words)
        ? 1
        : matches([path], words)
          ? 2
          : 3;
  const other = words.filter((word) => !matches([path, help ?? ''], [word]));
  const keyword = other.length ? keywords.find((item) => matches([item], other)) : null;
  const hint = keyword && keyword.charAt(0).toUpperCase() + keyword.slice(1);
  const context = 'parent' in section && hint ? `${help} · ${hint}` : hint || help;
  return [{ section, rank, help: context }];
}

export function settingsResults(query: string) {
  const words = terms(query);
  if (!words.length) return null;
  return SECTIONS.flatMap((section) => searchResult(section, words)).sort(
    (a, b) => a.rank - b.rank,
  );
}
