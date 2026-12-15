const DID: Record<string, string> = {
  attachment_place: 'copied an attachment to its computer',
  save_to_library: 'saved a file to your Library',
  message_bot: 'messaged a teammate',
  ask_user: 'asked you a question',
  request_credential: 'asked you for a credential',
  list_secrets: 'checked which saved secrets it may use',
  list_bots: 'looked up its teammates',
  create_bot: 'created a bot',
  native_agent: 'worked on your computer',
  computer_run: 'ran a command on a computer',
  worker_command: 'ran a command on a computer',
  computer_inventory: 'looked for a computer to use',
  job_status: 'checked on a computer task',
  workspace_file: 'worked with your files',
  ms_todo: 'read Microsoft To Do',
  datetime: 'checked the date and time',
  calculate: 'did a calculation',
  convert_currency: 'converted a currency amount',
  weather: 'checked the weather',
  show_html: 'showed a card',
  publish_page: 'made a page',
  page_list: 'listed its pages',
  remember: 'saved a note',
  knowledge_search: 'searched its notes',
  knowledge_read: 'read a note',
  knowledge_source: 'looked up a source',
  set_responsibility: 'updated its job',
  change_setting: 'changed a setting',
  propose_setting: 'asked to change a setting',
  app_status: 'checked Botroom’s settings',
  set_model: 'changed its model',
  set_bots_model: 'changed every bot’s model',
  rename_self: 'renamed itself',
  propose_schedule: 'proposed a schedule',
  propose_skill: 'drafted a skill',
  propose_permission: 'asked for a permission',
  propose_access: 'asked for access',
  request_workspace_timezone: 'asked you for the workspace timezone',
  skill_load: 'used a skill',
  skill_file: 'read a skill’s file',
  list_models: 'looked up the models it can use',
  cloud_acquire: 'started a cloud computer',
  cloud_action: 'used a cloud computer',
  cloud_release: 'paused a cloud computer',
};
const REASONS: Record<string, string> = {
  model_error: 'the model returned an error',
  interrupted: 'it was interrupted',
  cancelled: 'it was cancelled',
  timeout: 'it ran out of time',
  deadline: 'it ran out of time',
  aborted: 'it was stopped',
};
const own = (map: Record<string, string>, key: string) =>
  Object.hasOwn(map, key) ? map[key] : undefined;

export type ActivityRow = { kind: string; text: string; chatId: string | null };
export function activitySentence(
  row: ActivityRow,
  botOfChat: (chatId: string) => string | undefined,
): string {
  if (row.kind === 'tool') {
    const delegation = /^(.+?) → message_bot → (.+)$/.exec(row.text);
    if (delegation) return `${delegation[1]} messaged ${delegation[2]}`;
    const tool = /^(.+) → ([a-z_]+)$/.exec(row.text);
    if (tool) return `${tool[1]} ${own(DID, tool[2]!) ?? 'used a tool'}`;
  }
  if (row.kind === 'error') {
    const run = /^Run [a-z_]+: ([a-z_]+)$/.exec(row.text);
    if (run) {
      const bot = row.chatId ? botOfChat(row.chatId) : undefined;
      const reason = own(REASONS, run[1]!);
      const reply = bot ? `A reply from ${bot}` : 'A reply';
      return reason ? `${reply} failed: ${reason}` : `${reply} didn’t finish`;
    }
  }
  if (row.kind === 'bot') {
    const created = /^Created (.+)$/.exec(row.text);
    if (created) return `${created[1]} was created`;
  }
  return row.text;
}
