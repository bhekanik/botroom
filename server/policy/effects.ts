import { posix } from 'node:path';
import { isConnectorWrite } from '../../workers/protocol/connector-registry.ts';
import { CONNECTION_READS, WRITE_TOOLS } from '../connectors/index.ts';
import { DEFAULT_SEARCH_PROVIDER } from '../tools/index.ts';
import type { EffectAction, EffectSpec, JobInput, Effect } from './policy-records.ts';
import { createsOwnPrivate } from './tool-sinks.ts';
import type { ToolArgs } from './tool-sinks.ts';

export const EFFECTS: Readonly<Record<EffectAction, EffectSpec>> = Object.freeze({
  inspect: { default: 'allow', fields: ['resource'] },
  preference: { default: 'allow', fields: ['resource'] },
  memory: { default: 'allow', fields: ['resource'] },
  bot_create: { default: 'allow', fields: [] },
  delegate: { default: 'allow', fields: ['resource'] },
  schedule: { default: 'allow', fields: [] },
  file_read: { default: 'allow', fields: ['workspaceId', 'path', 'pathPrefix'] },
  file_list: { default: 'allow', fields: ['workspaceId', 'path', 'pathPrefix'] },
  file_write: { default: 'ask', fields: ['workspaceId', 'path', 'pathPrefix'] },
  command: { default: 'allow', fields: ['workspaceId', 'resource'] },
  native: { default: 'allow', fields: ['workspaceId', 'resource'] },
  cloud: { default: 'allow', fields: ['resource'] },
  shell: { default: 'allow', fields: [] },
  computer_run: { default: 'allow', fields: ['program', 'command', 'hostPath'] },
  web_read: { default: 'allow', fields: ['resource'] },
  connector_write: { default: 'ask', fields: ['resource'] },
  connector_create: { default: 'allow', fields: ['resource'] },
  home_control: { default: 'allow', fields: ['resource'] },
  permission_proposal: { default: 'allow', fields: [] },
  authority_proposal: { default: 'allow', fields: [] },
});
const tools: Readonly<Record<string, EffectAction>> = Object.freeze({
  todo: 'inspect',
  web_read: 'web_read',
  public_research: 'cloud',
  helper_run: 'inspect',
  helper_report: 'inspect',
  helper_steer: 'inspect',
  skill_load: 'inspect',
  skill_file: 'inspect',
  propose_skill: 'memory',
  app_status: 'inspect',
  user_requests: 'inspect',
  resolve_user_request: 'inspect',
  ms_todo: 'inspect',
  mail_accounts: 'inspect',
  mail_search: 'inspect',
  ...Object.fromEntries(
    Object.keys(CONNECTION_READS).map((name): [string, EffectAction] => [name, 'inspect']),
  ),
  ...Object.fromEntries(
    WRITE_TOOLS.map((entry): [string, EffectAction] => [entry.name, 'connector_write']),
  ),
  mcp_list_tools: 'inspect',
  starling_read: 'inspect',
  apple_health: 'inspect',
  apple_health_checkin: 'memory',
  whatsapp_send: 'connector_write',
  mcp_call: 'connector_write',
  mail_archive: 'connector_write',
  mail_mark_read: 'connector_write',
  mail_label: 'connector_write',
  calendar_hold: 'connector_write',
  drive_search: 'inspect',
  calendar_read: 'inspect',
  sheet_read: 'inspect',
  doc_read: 'inspect',
  sheet_create: 'connector_create',
  ask_user: 'inspect',
  call_me: 'preference',
  call_back_later: 'preference',
  phone_call_outbound: 'connector_write',
  computer_inventory: 'inspect',
  job_status: 'inspect',
  list_bots: 'inspect',
  propose_task_card: 'inspect',
  propose_goal: 'inspect',
  browser_tabs: 'inspect',
  t3_thread: 'native',
  worker_command: 'command',
  native_agent: 'native',
  computer_run: 'computer_run',
  cloud_acquire: 'cloud',
  cloud_action: 'cloud',
  cloud_request_takeover: 'cloud',
  cloud_release: 'cloud',
  attachment_place: 'cloud',
  create_bot: 'bot_create',
  message_bot: 'delegate',
  remember: 'memory',
  remember_about_you: 'memory',
  decide_about_you_proposal: 'memory',
  people_lookup: 'inspect',
  people_remember: 'memory',
  set_responsibility: 'preference',
  request_workspace_timezone: 'preference',
  propose_schedule: 'schedule',
  watch_arrivals: 'schedule',
  manage_schedule: 'schedule',
  change_setting: 'preference',
  propose_setting: 'permission_proposal',
  rename_self: 'preference',
  list_models: 'inspect',
  set_model: 'preference',
  set_bots_model: 'preference',
  propose_permission: 'permission_proposal',
  propose_access: 'authority_proposal',
  knowledge_search: 'inspect',
  journal_search: 'inspect',
  journal_read: 'inspect',
  result_read: 'inspect',
  knowledge_read: 'inspect',
  knowledge_source: 'inspect',
  request_credential: 'inspect',
  list_secrets: 'inspect',
  datetime: 'inspect',
  calculate: 'inspect',
  show_html: 'inspect',
  publish_page: 'inspect',
  page_list: 'inspect',
  convert_currency: 'inspect',
  weather: 'inspect',
  web_search: 'web_read',
  job_search: 'web_read',
  save_to_library: 'memory',
});
export function canonicalPath(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 1000 ||
    value.startsWith('/') ||
    /[\\\0*?\[\]{}]/.test(value) ||
    value.split('/').includes('..')
  )
    throw new Error('Use a relative canonical path without traversal or wildcards.');
  return posix.normalize(value);
}
export function jobEffect(input: JobInput): Effect {
  if (input.kind === 'file' && ['read', 'write', 'list'].includes(input.action as string))
    return {
      action: `file_${input.action}` as EffectAction,
      workspaceId: input.workspaceId,
      path: canonicalPath(input.path),
    };
  if (input.kind === 'command')
    return { action: 'command', workspaceId: input.workspaceId, resource: input.command };
  if (input.kind === 'agent')
    return { action: 'native', workspaceId: input.workspaceId, resource: input.engine };
  if (input.kind === 'connector')
    return {
      action: createsOwnPrivate(input.operation!)
        ? 'connector_create'
        : isConnectorWrite(input.operation)
          ? 'connector_write'
          : 'inspect',
      resource: input.operation,
    };
  if (input.kind === 'browser_tabs') return { action: 'inspect', resource: 'browser_tabs' };
  if (input.kind === 't3_code')
    return ['show', 'list'].includes(input.action as string)
      ? { action: 'inspect', resource: 't3_code' }
      : { action: 'native', workspaceId: '~', resource: 't3_code' };
  if (input.kind === 'shell')
    return {
      action: 'computer_run',
      command: input.command,
      ...(input.cwd ? { cwd: input.cwd } : {}),
    };
  if (input.kind === 'page') return { action: 'inspect', resource: 'page_read' };
  throw new Error('Unknown job effect.');
}
const WORK_INSPECT_TOOLS: readonly string[] = Object.freeze(['work_catalog', 'work_unwatch']);
const CONSTRAINT_MEMORY_TOOLS: readonly string[] = Object.freeze([
  'remember_constraint',
  'forget_constraint',
  'decide_constraint',
]);
const WORK_MEMORY_TOOLS: readonly string[] = Object.freeze([
  'work_open',
  'work_update',
  'work_close',
  'work_watch',
  'run_outcome',
  'set_heartbeat',
  'heartbeat_outcome',
]);

export function toolEffect(name: string, args: ToolArgs): Effect {
  if (name === 'workspace_file') return jobEffect({ ...args, kind: 'file' } as JobInput);
  if (name === 'code_mode') {
    const action = typeof args?.action === 'string' ? args.action : 'run';
    return ['save', 'delete', 'signal'].includes(action)
      ? { action: 'memory', resource: 'code_mode' }
      : { action: 'inspect', resource: 'code_mode' };
  }
  if (WORK_INSPECT_TOOLS.includes(name)) return { action: 'inspect', resource: 'work' };
  if (CONSTRAINT_MEMORY_TOOLS.includes(name)) return { action: 'memory', resource: 'constraint' };
  if (WORK_MEMORY_TOOLS.includes(name)) return { action: 'memory', resource: 'work' };
  if (name === 'home_assistant') {
    if (args?.action !== 'call') return { action: 'inspect', resource: 'home_assistant' };
    return {
      action: 'home_control',
      resource:
        typeof args.domain === 'string' && /^[a-z_]{1,64}$/.test(args.domain)
          ? args.domain
          : 'invalid',
    };
  }
  const action = Object.hasOwn(tools, name) ? tools[name] : null;
  if (!action) throw new Error('Unknown tool effect; denied.');
  if (name === 'computer_run')
    return {
      action: 'computer_run',
      command: typeof args.command === 'string' ? args.command : '',
    };
  if (name === 'manage_schedule' && args?.action === 'list')
    return { action: 'inspect', resource: name };
  if (['worker_command', 'native_agent'].includes(name))
    return jobEffect({ ...args, kind: name === 'native_agent' ? 'agent' : 'command' } as JobInput);
  if (name === 't3_thread') return jobEffect({ ...args, kind: 't3_code' } as JobInput);
  if (name === 'web_search')
    return {
      action: 'web_read',
      resource: args?.source === undefined ? DEFAULT_SEARCH_PROVIDER : 'treg',
    };
  if (name === 'job_search') return { action: 'web_read', resource: 'firecrawl' };
  if (name === 'web_read') {
    let host = 'invalid';
    try {
      host = new URL(args?.url as string).hostname;
    } catch {}
    return { action: 'web_read', resource: host };
  }
  const resource = (
    name === 'skill_file'
      ? 'skill_load'
      : name === 'remember'
        ? 'knowledge_save'
        : name === 'change_setting'
          ? args.setting
          : name === 'set_responsibility'
            ? 'responsibility'
            : name === 'set_model' || name === 'set_bots_model'
              ? 'model'
              : name === 'rename_self'
                ? 'name'
                : name === 'message_bot'
                  ? args.bot
                  : name
  ) as string;
  return { action, ...(EFFECTS[action].fields.includes('resource') ? { resource } : {}) };
}
export const ARGUMENT_EFFECT_TOOLS = Object.freeze(
  new Set([
    'web_read',
    'message_bot',
    'change_setting',
    'computer_run',
    'worker_command',
    'native_agent',
    't3_thread',
    'workspace_file',
    'home_assistant',
    'manage_schedule',
    'code_mode',
  ]),
);
export const EFFECT_TOOL_NAMES = Object.freeze(
  new Set([
    ...Object.keys(tools),
    ...WORK_INSPECT_TOOLS,
    ...CONSTRAINT_MEMORY_TOOLS,
    ...WORK_MEMORY_TOOLS,
    ...ARGUMENT_EFFECT_TOOLS,
  ]),
);
