import { useCallback } from 'react';
import { useWorkspace } from '@/workspace-context';

export function useEnsureChat(botId: string) {
  const { chatId, bot, openDesk } = useWorkspace();
  const usable = !!chatId && bot?.id === botId;
  return useCallback(async (): Promise<string> => {
    if (usable && chatId) return chatId;
    return openDesk(botId);
  }, [usable, chatId, botId, openDesk]);
}
