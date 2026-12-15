import type { WorkspaceValue } from '@/workspace-context';
import { type ReactNode } from 'react';
import type { useNavigate } from '@tanstack/react-router';
import {
  CheckCheck,
  Keyboard,
  ListChecks,
  Stethoscope,
  Moon,
  MoonStar,
  PanelRight,
  ScrollText,
  Settings,
  SquarePen,
  Sun,
} from 'lucide-react';
import {
  newRequestId,
  startDream,
  startDreamAll,
  stopDreamAll,
  conversationOf,
  type Bot,
} from '@/data';
import type { useTheme } from '@/lib';
import type { useToast } from '@/components';
import { SECTIONS, sectionPath } from '@/routes';
import type { useSettingsNavigation } from '@/routes';
import type { useNerdView } from '@/workspace-context';
import type { useMarkAllRead } from '@/notifications';
import { matches } from './search';
import { setHelpOpen } from '@/shortcuts';
import { runActive } from '@/dream';

export type Action = {
  key: string;
  label: string;
  keywords?: string[];
  icon: ReactNode;
  shortcut?: string;
  bot?: Bot;
  run: () => void | Promise<void>;
};

const isDark = () =>
  typeof document !== 'undefined' && document.documentElement.classList.contains('dark');

type PaletteActionContext = Pick<WorkspaceValue, 'state' | 'refresh' | 'openNewBot'> & {
  selected: Bot | null;
  words: string[];
  runAsync: (work: () => Promise<void>) => Promise<void>;
  toast: ReturnType<typeof useToast>;
  close: () => void;
  navigate: ReturnType<typeof useNavigate>;
  settings: ReturnType<typeof useSettingsNavigation>;
  nerd: ReturnType<typeof useNerdView>;
  setTheme: ReturnType<typeof useTheme>['setTheme'];
  markAllRead: ReturnType<typeof useMarkAllRead>;
};

export function paletteActions({
  state,
  selected,
  words,
  runAsync,
  refresh,
  toast,
  close,
  openNewBot,
  navigate,
  settings,
  nerd,
  setTheme,
  markAllRead,
}: PaletteActionContext): Action[] {
  const query = words.join(' ');
  const perBot = (bot: Bot): Action[] => {
    const chat = conversationOf(state, bot.id);
    return [
      ...(chat
        ? [
            {
              key: `dream:${bot.id}`,
              label: `Dream now (${bot.name})`,
              keywords: ['dreaming', 'memory'],
              icon: <MoonStar strokeWidth={1.75} />,
              bot,
              run: () =>
                runAsync(async () => {
                  await startDream(chat.id, newRequestId()).catch((reason) => {
                    void refresh().catch(() => {});
                    throw reason;
                  });
                  toast.show(`${bot.name} is dreaming`);
                  void refresh();
                }),
            },
          ]
        : []),
    ];
  };
  const targets = words.length ? state.bots : selected ? [selected] : [];
  return [
    {
      key: 'new-bot',
      label: 'New bot',
      keywords: ['create', 'add'],
      icon: <SquarePen strokeWidth={1.75} />,
      run: () => {
        close();
        openNewBot();
      },
    },
    ...targets.flatMap(perBot),
    ...(state.bots.length
      ? [
          runActive(state.dreamAll?.run) && state.dreamAll?.run
            ? {
                key: 'dream-all',
                label: 'Stop dreaming all bots',
                keywords: ['dreaming', 'memory', 'every'],
                icon: <MoonStar strokeWidth={1.75} />,
                run: () =>
                  runAsync(async () => {
                    const current = state.dreamAll?.run;
                    if (current)
                      await stopDreamAll(current.id).catch((reason) => {
                        void refresh().catch(() => {});
                        throw reason;
                      });
                    toast.show('Stopped dreaming');
                    void refresh();
                  }),
              }
            : {
                key: 'dream-all',
                label: 'Dream all bots',
                keywords: ['dreaming', 'memory', 'every', 'nightly'],
                icon: <MoonStar strokeWidth={1.75} />,
                run: () =>
                  runAsync(async () => {
                    await startDreamAll(newRequestId()).catch((reason) => {
                      void refresh().catch(() => {});
                      throw reason;
                    });
                    toast.show('All bots are dreaming');
                    void refresh();
                  }),
              },
        ]
      : []),
    ...(markAllRead.available
      ? [
          {
            key: 'mark-all-read',
            label: 'Mark all as read',
            keywords: ['unread', 'replies', 'clear'],
            icon: <CheckCheck strokeWidth={1.75} />,
            run: () => {
              close();
              void markAllRead.run();
            },
          },
        ]
      : []),
    ...(state.doctorSettings
      ? [
          {
            key: 'doctor',
            label: 'Open doctor',
            keywords: ['retry', 'failed', 'heal', 'audit'],
            icon: <Stethoscope strokeWidth={1.75} />,
            run: () => {
              close();
              void navigate({ to: '/doctor' });
            },
          },
        ]
      : []),
    {
      key: 'logs',
      label: 'Open Activity & logs',
      keywords: ['deliveries', 'calls', 'meetings', 'activity', 'logs', 'history'],
      icon: <ScrollText strokeWidth={1.75} />,
      run: () => {
        close();
        void navigate({ to: '/logs' });
      },
    },
    ...[...SECTIONS]
      .sort(
        (a, b) => Number(b.label.toLowerCase() === query) - Number(a.label.toLowerCase() === query),
      )
      .map((section): Action => ({
        key: `settings:${section.id}`,
        label: `Open Settings → ${sectionPath(section.id)}`,
        keywords: ['preferences', ...section.keywords],
        icon: <Settings strokeWidth={1.75} />,
        run: () => {
          close();
          settings.open(section.id);
        },
      })),
    ...(selected
      ? [
          {
            key: 'panel',
            label: 'Toggle bot panel',
            keywords: ['details', 'memory', 'library', 'computer'],
            icon: <PanelRight strokeWidth={1.75} />,
            run: () => {
              close();
              void navigate({
                to: '.',
                search: (prev) => ({ ...prev, panel: prev.panel ? undefined : 'details' }),
              });
            },
          },
        ]
      : []),
    {
      key: 'nerd-view',
      label: nerd.on ? 'Turn off Nerd view' : 'Turn on Nerd view',
      keywords: ['steps', 'details', 'cost', 'model', 'technical', 'how'],
      icon: <ListChecks strokeWidth={1.75} />,
      run: () => {
        close();
        void nerd.set(!nerd.on).then((problem) => {
          if (problem) toast.show(problem);
        });
      },
    },
    {
      key: 'theme',
      label: 'Toggle theme',
      keywords: ['dark', 'light', 'appearance'],
      icon: isDark() ? <Sun strokeWidth={1.75} /> : <Moon strokeWidth={1.75} />,
      run: () => {
        close();
        setTheme(isDark() ? 'light' : 'dark');
      },
    },
    {
      key: 'shortcuts',
      label: 'Keyboard shortcuts',
      keywords: ['keys', 'help'],
      icon: <Keyboard strokeWidth={1.75} />,
      run: () => {
        close();
        setHelpOpen(true);
      },
    },
  ].filter((action) => !words.length || matches([action.label, ...(action.keywords ?? [])], words));
}
