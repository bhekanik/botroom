import { useNavigate } from '@tanstack/react-router';
import { recordSearchEvent, type SearchResult } from './search-api';
import { targetOf } from './open-result';

export function useOpenResult(session: string) {
  const navigate = useNavigate();
  return (result: SearchResult): boolean => {
    const target = targetOf(result);
    if (!target) return false;
    recordSearchEvent(session, 'result_opened', result.kind);
    const search = {
      ...(target.at ? { at: target.at } : {}),
      ...(target.panel ? { panel: target.panel } : {}),
    };
    void navigate(
      target.chatId
        ? {
            to: '/b/$botId/c/$chatId',
            params: { botId: target.botId, chatId: target.chatId },
            search,
          }
        : { to: '/b/$botId', params: { botId: target.botId }, search },
    );
    return true;
  };
}
