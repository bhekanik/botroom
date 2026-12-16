export const CORE_TOOLS: ReadonlySet<string> = new Set([
  'app_status',
  'starling_read',
  'apple_health',
  'ask_user',
  'calculate',
  'calendar_read',
  'cloud_acquire',
  'cloud_action',
  'cloud_release',
  'cloud_request_takeover',
  'code_mode',
  'computer_inventory',
  'computer_run',
  'datetime',
  'helper_report',
  'helper_run',
  'journal_read',
  'journal_search',
  'knowledge_search',
  'mail_accounts',
  'mail_read',
  'mail_search',
  'message_bot',
  'native_agent',
  'propose_task_card',
  'publish_page',
  'remember',
  'remember_about_you',
  'resolve_user_request',
  'result_read',
  'run_outcome',
  'skill_load',
  't3_thread',
  'todo',
  'web_read',
  'web_search',
]);

export const DEFERRED_LINE_CHARS = 120;
export const TOOL_LOAD_LIMIT = 3;

export function deferredLine(description: string): string {
  const flat = description.replace(/\s+/g, ' ').trim();
  const sentence = /^.*?[.!?](?=\s|$)/.exec(flat)?.[0] ?? flat;
  if (sentence.length <= DEFERRED_LINE_CHARS) return sentence;
  const cut = sentence.slice(0, DEFERRED_LINE_CHARS - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > 40 ? cut.slice(0, at) : cut).replace(/[\s,;:.-]+$/, '')}…`;
}
