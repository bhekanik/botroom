import { CONNECTION_READS } from '../connectors/index.ts';

export const MAX_PARALLEL_TEAMMATES = 4;
export const PARALLEL_TOOLS = Object.freeze(
  new Set([
    'message_bot',
    'web_search',
    'web_read',
    'job_search',
    'mail_accounts',
    'mail_search',
    'drive_search',
    'calendar_read',
    'sheet_read',
    'doc_read',
    'starling_read',
    'apple_health',
    'people_lookup',
    'mcp_list_tools',
    ...Object.keys(CONNECTION_READS),
    'list_secrets',
    'list_bots',
    'list_models',
    'app_status',
    'user_requests',
    'computer_inventory',
    'job_status',
    'knowledge_search',
    'journal_search',
    'journal_read',
    'result_read',
    'knowledge_read',
    'knowledge_source',
    'skill_load',
    'skill_file',
    'datetime',
    'calculate',
    'convert_currency',
    'weather',
    'work_catalog',
  ]),
);
export const isParallelTool = (name: string) => PARALLEL_TOOLS.has(name);
export const teammateSlotKey = (chat: { rootId: string; lineage: string[] }) =>
  `${chat.rootId}\u0000${chat.lineage.length}`;
