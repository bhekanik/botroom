import type { Chat, WorkspaceState } from './schema';

export function conversationOf(state: Pick<WorkspaceState, 'chats'>, botId: string): Chat | null {
  return state.chats.find((c) => c.botId === botId && c.kind === 'desk') ?? null;
}

export function conversationPreview(state: Pick<WorkspaceState, 'chats'>, botId: string): string {
  return conversationOf(state, botId)?.preview ?? 'Nothing yet';
}
