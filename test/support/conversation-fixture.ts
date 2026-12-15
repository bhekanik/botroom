export const deskChat = (response: { body: { data: { chatId: string; botId: string } } }) => ({
  id: response.body.data.chatId,
  botId: response.body.data.botId,
});
export const transcriptPath = (chatId: string, query = '') =>
  `/api/v1/chats/${encodeURIComponent(chatId)}/transcript${query ? `?${query}` : ''}`;
