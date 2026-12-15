import { useConversation } from './use-conversation';
import { renderConversation } from './conversation-view';

export function Conversation() {
  const view = useConversation();
  if (!view) return null;
  return renderConversation(view);
}
