import { useShortcut } from '@/shortcuts';
import { useWorkspace } from '@/workspace-context';
import { usePanelRoute } from '@/routes';
import { BotPanelView } from './BotPanelView';

export function BotPanelSlot({ closing }: { closing: boolean }) {
  const { bot } = useWorkspace();
  const route = usePanelRoute();
  useShortcut('panel', () => route.toggle('details'));
  return bot ? <BotPanelView key={bot.id} closing={closing} /> : null;
}
