import { useEffect } from 'react';
import { continueSetup } from '@/data';
import type { WorkspaceValue } from '@/workspace-context';

export function useSetupContinuation({
  state,
  bot,
  chatId,
  card,
  settled,
  refresh,
}: Pick<WorkspaceValue, 'state' | 'bot' | 'chatId' | 'card' | 'settled' | 'refresh'>) {
  const onboarding = state.onboarding;
  useEffect(() => {
    if (card !== 'setup' || !bot || !chatId || !settled || onboarding?.botId !== bot.id) return;
    void continueSetup(onboarding, chatId, refresh).catch(() => undefined);
  }, [card, bot, chatId, settled, onboarding, refresh]);
}
