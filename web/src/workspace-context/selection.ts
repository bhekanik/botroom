const KEY = 'botroom.last';
export type LastSelection = { botId: string; chatId: string | null };

export function readLast(): LastSelection | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (value && typeof value === 'object' && typeof (value as LastSelection).botId === 'string') {
      const chatId = (value as LastSelection).chatId;
      return {
        botId: (value as LastSelection).botId,
        chatId: typeof chatId === 'string' ? chatId : null,
      };
    }
  } catch {}
  return null;
}
export function saveLast(selection: LastSelection) {
  try {
    localStorage.setItem(KEY, JSON.stringify(selection));
  } catch {}
}
