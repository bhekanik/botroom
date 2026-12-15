import { section } from '@earendil-works/pi-durable';
import { TOOL_SEARCH_TOOL_NAME } from '@earendil-works/pi-durable/tool-search';
import { deferredLine, TOOL_LOAD_LIMIT } from './core-tools.ts';
import type { PromptSection } from '@earendil-works/pi-durable';
import type { Store } from '../store/index.ts';

export function deferredToolsSection(
  store: Pick<Store, 'db'>,
  includeTool: (name: string, conversationId: string | null) => boolean = () => true,
): PromptSection {
  return section('deferred_tools', (input) => {
    const id = store.db.prepare('SELECT id FROM chats WHERE id=?').get(input.conversationId)?.id;
    const chatId = typeof id === 'string' ? id : null;
    const named = [...input.agent.tools, ...input.agent.deferred]
      .filter((tool) => tool.deferred === true && includeTool(tool.name, chatId))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    if (!named.length) return undefined;
    return `You also have these tools. Their full definitions load on request. Before the first use of one that you have not loaded, call ${TOOL_SEARCH_TOOL_NAME} with its exact name and limit ${TOOL_LOAD_LIMIT}; the search is ranked, so the tool you want is among the first ${TOOL_LOAD_LIMIT} it loads. Loading a tool gives you no new permission: the same rules apply to every call.\n${named.map((tool) => `- ${tool.name}: ${deferredLine(tool.description)}`).join('\n')}`;
  });
}
