import { useCallback, useState } from 'react';
import { lazyDialog } from '@/lib';
import { useShortcut } from '@/shortcuts';

export const newBotDialog = lazyDialog(() =>
  import('./NewBotDialog').then((module) => module.NewBotDialog),
);

export function useNewBot() {
  const [newBot, setNewBot] = useState({ open: false, name: '' });
  const openNewBot = useCallback((name = '') => setNewBot({ open: true, name }), []);
  useShortcut('newBot', () => openNewBot());
  return {
    openNewBot,
    dialog: {
      open: newBot.open,
      initialName: newBot.name,
      onOpenChange: (open: boolean) => setNewBot((current) => ({ ...current, open })),
    },
  };
}
