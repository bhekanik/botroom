import { useNavigate } from '@tanstack/react-router';
import { useToast } from '@/components';
import { useTheme } from '@/lib';
import { useMarkAllRead } from '@/notifications';
import { useSettingsNavigation } from '@/routes';
import { useNerdView, useWorkspace } from '@/workspace-context';
import { setPaletteOpen } from './open';
import { paletteActions, type Action } from './palette-actions';

export function usePaletteActions(
  words: string[],
  runAsync: (work: () => Promise<void>) => Promise<void>,
): Action[] {
  const { state, bot: selected, openNewBot, refresh } = useWorkspace();
  const navigate = useNavigate();
  const toast = useToast();
  const { setTheme } = useTheme();
  const settings = useSettingsNavigation();
  const nerd = useNerdView();
  const markAllRead = useMarkAllRead();
  return paletteActions({
    state,
    selected,
    words,
    runAsync,
    refresh,
    toast,
    close: () => setPaletteOpen(false),
    openNewBot,
    navigate,
    settings,
    nerd,
    setTheme,
    markAllRead,
  });
}
