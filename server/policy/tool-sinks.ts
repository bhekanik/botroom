import { COMPOSIO_HOST, CONNECTION_READS, WRITE_TOOLS } from '../connectors/index.ts';
import { computerCallWords } from './computer-call-words.ts';
import { SINKS, joinLabels, normalizeLabel } from '../trust/index.ts';
import {
  FIRECRAWL_HOST,
  DEFAULT_SEARCH_PROVIDER,
  homeFirecrawlBase,
  searchProvider,
} from '../tools/index.ts';
import { computerCrossing, computerStepClass, validateAction } from '../computers/index.ts';
import { GRANTABLE_DOMAINS, callWords, checkArgs as checkHomeArgs } from '../tools/index.ts';
import type { Crossing as ComputerCrossing, StepAction } from '../computers/index.ts';
import type { LabelsInput, TrustAction, TrustLabel } from '../trust/index.ts';

export type ToolSinkName =
  | 'local_read'
  | 'net.read'
  | 'net.send'
  | 'file.write'
  | 'state.change'
  | 'render.external'
  | 'per_call';
export type ToolDataClass = 'public' | 'private' | 'run';
type SinkLabels = {
  readonly sink: ToolSinkName;
  readonly dataClass: ToolDataClass;
  readonly ownComputer?: true;
  readonly interactiveApproval?: true;
};
export type Watchable = {
  readonly reads: readonly string[];
  readonly args: readonly string[];
  readonly route: 'connected_account' | 'paired_computer';
  readonly id: string;
  readonly time: string | null;
};
export type Standing = {
  readonly words: string;
  readonly undo: string;
  readonly after: readonly string[];
};
export type HostSink = SinkLabels & {
  readonly watchable?: Watchable;
  readonly standing?: Standing;
  readonly hosts: readonly string[] | 'argument';
  readonly methods: readonly string[];
  readonly ownAccount?: true;
  readonly creates?: 'own-private';
  readonly via?: 'connection_write' | 'standing_action';
};
export type RoutedSink = SinkLabels & {
  readonly watchable?: Watchable;
  readonly standing?: undefined;
  readonly hosts?: undefined;
  readonly methods?: undefined;
  readonly ownAccount?: undefined;
  readonly creates?: undefined;
  readonly via?: 'job' | 'computer' | 'home_assistant' | 'public_research' | 'outbound_phone';
};
export type ToolSink = HostSink | RoutedSink;
export type ToolArgs = Record<string, unknown>;
export type Crossing = TrustAction & { grantPathPrefix?: string; dataClass?: string };
export type PageState = string | { url?: unknown } | null;
export type CrossingContext = { page?: PageState; marked?: boolean; homeHost?: string | null };
export type CallLabels = TrustLabel & { sources: unknown[] };
export type ToolCallCopy = { words: string; title?: string; grant?: string };

const local: ToolSink = Object.freeze({ sink: 'local_read', dataClass: 'run' });
const state: ToolSink = Object.freeze({ sink: 'state.change', dataClass: 'run' });
const interactiveState: ToolSink = Object.freeze({ ...state, interactiveApproval: true });
const read = (
  dataClass: ToolDataClass,
  hosts: string[] | 'argument',
  methods = ['GET'],
): ToolSink =>
  Object.freeze({
    sink: 'net.read',
    dataClass,
    hosts: Array.isArray(hosts) ? Object.freeze(hosts) : hosts,
    methods: Object.freeze(methods),
  });
const connectorRead = (hosts: string[]): HostSink =>
  Object.freeze({
    sink: 'net.read',
    dataClass: 'private',
    hosts: Object.freeze(hosts),
    methods: Object.freeze(['GET']),
    ownAccount: true,
  });
const connectionRead: ToolSink = Object.freeze({
  ...connectorRead([COMPOSIO_HOST]),
  methods: Object.freeze(['POST']),
});
const connectionWrite: ToolSink = Object.freeze({
  sink: 'net.send',
  dataClass: 'private',
  hosts: Object.freeze([COMPOSIO_HOST]),
  methods: Object.freeze(['POST']),
  via: 'connection_write',
});
export const isConnectionWrite = (name: string): boolean =>
  Object.hasOwn(TOOL_SINKS, name) && TOOL_SINKS[name]!.via === 'connection_write';
const standingWrite = (standing: Standing): ToolSink =>
  Object.freeze({
    sink: 'net.send',
    dataClass: 'private',
    hosts: Object.freeze([COMPOSIO_HOST]),
    methods: Object.freeze(['POST']),
    via: 'standing_action',
    standing: Object.freeze(standing),
  });
const connectorCreate = (hosts: string[]): ToolSink =>
  Object.freeze({
    sink: 'net.send',
    dataClass: 'private',
    hosts: Object.freeze(hosts),
    methods: Object.freeze(['POST']),
    creates: 'own-private',
  });
export const createsOwnPrivate = (name: string): boolean =>
  Object.hasOwn(TOOL_SINKS, name) ? TOOL_SINKS[name]!.creates === 'own-private' : false;
const job = (sink: ToolSinkName, dataClass: ToolDataClass): ToolSink =>
  Object.freeze({ sink, dataClass, via: 'job' });
const interactiveJob = Object.freeze({ ...job('per_call', 'run'), interactiveApproval: true });
const computer: ToolSink = Object.freeze({
  sink: 'per_call',
  dataClass: 'run',
  via: 'computer',
  ownComputer: true,
});
const computerLease: ToolSink = Object.freeze({
  sink: 'per_call',
  dataClass: 'run',
  via: 'job',
  ownComputer: true,
});
const home: ToolSink = Object.freeze({
  sink: 'per_call',
  dataClass: 'private',
  via: 'home_assistant',
});

const homeBase = homeFirecrawlBase();
const homeFirecrawlHost = homeBase ? new URL(homeBase).hostname : null;

export const TOOL_SINKS: Readonly<Record<string, ToolSink>> = Object.freeze({
  web_read: read('public', 'argument'),
  public_research: Object.freeze({
    sink: 'net.send',
    dataClass: 'private',
    via: 'public_research',
  }),
  phone_call_outbound: Object.freeze({
    sink: 'net.send',
    dataClass: 'private',
    via: 'outbound_phone',
  }),
  web_search: read('public', [
    new URL(searchProvider(DEFAULT_SEARCH_PROVIDER)!.base).hostname,
    ...(homeFirecrawlHost ? [homeFirecrawlHost] : []),
  ]),
  job_search: Object.freeze({
    ...connectorRead([FIRECRAWL_HOST]),
    methods: Object.freeze(['POST']),
  }),
  weather: read('public', ['geocoding-api.open-meteo.com', 'api.open-meteo.com']),
  home_assistant: home,
  convert_currency: read('public', ['api.frankfurter.dev', 'data-api.ecb.europa.eu']),
  calendar_read: Object.freeze({
    ...connectorRead(['www.googleapis.com']),
    watchable: Object.freeze({
      reads: Object.freeze(['calendar_read']),
      args: Object.freeze(['account', 'query']),
      route: 'connected_account',
      id: 'items[].id with items[].updated and items[].start',
      time: 'items[].updated',
    }),
  }),
  drive_search: connectorRead(['www.googleapis.com']),
  sheet_read: connectorRead(['sheets.googleapis.com']),
  doc_read: connectionRead,
  ...Object.fromEntries(
    Object.keys(CONNECTION_READS).map((name): [string, ToolSink] => [name, connectionRead]),
  ),
  ...Object.fromEntries(
    WRITE_TOOLS.map((entry): [string, ToolSink] => [entry.name, connectionWrite]),
  ),
  mcp_list_tools: Object.freeze({ sink: 'local_read', dataClass: 'private' }),
  starling_read: connectorRead(['api.starlingbank.com']),
  apple_health: Object.freeze({ sink: 'local_read', dataClass: 'private' }),
  apple_health_checkin: state,
  whatsapp_send: Object.freeze({
    sink: 'net.send',
    dataClass: 'private',
    hosts: Object.freeze(['web.whatsapp.com']),
    methods: Object.freeze(['POST']),
    via: 'connection_write',
  }),
  mcp_call: Object.freeze({
    sink: 'net.send',
    dataClass: 'private',
    hosts: 'argument',
    methods: Object.freeze(['POST']),
    via: 'connection_write',
  }),
  mail_archive: standingWrite({
    words: 'archive the mail',
    undo: 'move the message back to the inbox',
    after: ['mail_search'],
  }),
  mail_mark_read: standingWrite({
    words: 'mark the mail read',
    undo: 'mark the message unread',
    after: ['mail_search'],
  }),
  mail_label: standingWrite({
    words: 'put one of your labels on the mail',
    undo: 'take the label off the message',
    after: ['mail_search'],
  }),
  calendar_hold: standingWrite({
    words: 'add a hold to your own calendar, with no guests',
    undo: 'delete the hold',
    after: ['mail_search', 'calendar_read'],
  }),
  ms_todo: Object.freeze({
    ...connectorRead(['graph.microsoft.com']),
    watchable: Object.freeze({
      reads: Object.freeze(['ms_todo']),
      args: Object.freeze(['list', 'status']),
      route: 'paired_computer',
      id: 'tasks[].id',
      time: null,
    }),
  }),
  browser_tabs: job('local_read', 'private'),
  mail_search: Object.freeze({
    ...job('local_read', 'private'),
    watchable: Object.freeze({
      reads: Object.freeze(['gmail_search', 'mail_read']),
      args: Object.freeze(['accountId', 'query']),
      route: 'connected_account',
      id: 'messages[].id',
      time: 'messages[].date',
    }),
  }),
  sheet_create: connectorCreate(['sheets.googleapis.com']),
  computer_run: interactiveJob,
  worker_command: interactiveJob,
  native_agent: interactiveJob,
  t3_thread: job('per_call', 'run'),
  workspace_file: interactiveJob,
  cloud_acquire: computerLease,
  cloud_action: computer,
  cloud_request_takeover: computerLease,
  cloud_release: computerLease,
  attachment_place: job('file.write', 'private'),
  publish_page: Object.freeze({ sink: 'render.external', dataClass: 'private' }),
  mail_accounts: Object.freeze({ sink: 'local_read', dataClass: 'private' }),
  app_status: local,
  user_requests: local,
  resolve_user_request: state,
  job_status: local,
  list_bots: local,
  list_models: local,
  list_secrets: local,
  computer_inventory: local,
  datetime: local,
  calculate: local,
  code_mode: local,
  show_html: local,
  page_list: local,
  ask_user: local,
  call_me: state,
  call_back_later: state,
  propose_task_card: local,
  propose_goal: local,
  request_credential: local,
  todo: local,
  skill_load: local,
  skill_file: local,
  knowledge_search: local,
  journal_search: local,
  journal_read: local,
  result_read: local,
  knowledge_read: local,
  knowledge_source: local,
  work_catalog: local,
  helper_run: local,
  helper_report: local,
  helper_steer: local,
  remember: state,
  remember_about_you: state,
  decide_about_you_proposal: state,
  people_lookup: local,
  people_remember: state,
  save_to_library: state,
  propose_skill: state,
  remember_constraint: state,
  forget_constraint: state,
  decide_constraint: state,
  work_open: state,
  work_update: state,
  work_close: state,
  work_watch: state,
  work_unwatch: state,
  run_outcome: state,
  set_heartbeat: state,
  heartbeat_outcome: state,
  set_responsibility: state,
  rename_self: state,
  set_model: state,
  set_bots_model: state,
  change_setting: state,
  propose_setting: state,
  request_workspace_timezone: state,
  propose_permission: state,
  propose_access: state,
  propose_schedule: interactiveState,
  watch_arrivals: interactiveState,
  manage_schedule: interactiveState,
  create_bot: state,
  message_bot: state,
});

function computerStep(
  args: ToolArgs | null | undefined,
  { page = null, marked = true }: CrossingContext = {},
) {
  let action;
  try {
    action = validateAction(args?.action);
  } catch {
    return null;
  }
  const step = computerCrossing(action, { page, marked });
  return step ? { ...step, action } : null;
}

function homeCrossing(args: ToolArgs | null | undefined, host: string | null): Crossing | null {
  const checked = checkHomeArgs(args);
  if (!host || checked.problem) return null;
  if (checked.action !== 'call')
    return {
      sink: 'net.read',
      hosts: [host],
      methods: ['GET'],
      path: checked.path,
      hasQuery: false,
      ownAccount: true,
      grantPathPrefix: '/api/states',
    };
  return {
    sink: 'net.send',
    hosts: [host],
    methods: ['POST'],
    path: checked.path,
    grantPathPrefix: `/api/services/${checked.domain}/`,
    ...(GRANTABLE_DOMAINS.includes(checked.domain) ? {} : { grantable: false }),
  };
}

export function standingOf(name: string): Standing | null {
  return (Object.hasOwn(TOOL_SINKS, name) ? TOOL_SINKS[name]!.standing : undefined) ?? null;
}

export const STANDING_TOOL_NAMES: readonly string[] = Object.freeze(
  Object.keys(TOOL_SINKS)
    .filter((name) => TOOL_SINKS[name]!.standing)
    .sort(),
);

export function watchableOf(name: string): Watchable | null {
  return (Object.hasOwn(TOOL_SINKS, name) ? TOOL_SINKS[name]!.watchable : undefined) ?? null;
}

export function toolCrossing(
  name: string,
  args: ToolArgs | null | undefined,
  context: CrossingContext = {},
): Crossing | null {
  const entry = Object.hasOwn(TOOL_SINKS, name) ? TOOL_SINKS[name] : null;
  if (entry?.via === 'computer') return computerStep(args, context)?.crossing ?? null;
  if (entry?.via === 'home_assistant') return homeCrossing(args, context.homeHost ?? null);
  if (!entry || (!Object.hasOwn(SINKS, entry.sink) && entry.via !== 'job'))
    return { sink: 'unknown', opaque: true };
  if (entry.via === 'job' || entry.sink !== 'net.read') return null;
  if (name === 'web_search' && args?.source !== undefined)
    return { sink: 'net.read', hosts: ['treg.to'], methods: ['POST'], hasQuery: true };
  if (entry.ownAccount)
    return {
      sink: 'net.read',
      tool: name,
      hosts: [...entry.hosts],
      methods: [...entry.methods],
      hasQuery: false,
      ownAccount: true,
    };
  if (entry.hosts !== 'argument')
    return {
      sink: 'net.read',
      hosts: [...(entry.hosts as readonly string[])],
      methods: [...(entry.methods as readonly string[])],
      hasQuery: true,
    };
  let url = null;
  try {
    url = new URL(args?.url as string);
  } catch {
    url = null;
  }
  if (!url?.hostname)
    return { sink: 'net.read', methods: [...(entry.methods as readonly string[])], hasQuery: true };
  return {
    sink: 'net.read',
    url: url.href,
    methods: [...(entry.methods as readonly string[])],
    hasQuery: !!url.search,
  };
}

const CONNECTOR_WORDS: Readonly<Record<string, string>> = Object.freeze({
  ...Object.fromEntries(
    Object.entries(CONNECTION_READS).map(([name, read]): [string, string] => [name, read.words]),
  ),
  calendar_read: 'read your Google Calendar',
  drive_search: 'search your Google Drive',
  sheet_read: 'read your Google Sheet',
  ms_todo: 'read your Microsoft To Do',
});
const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

export function connectorReadsOn(hosts: string[]): string[] {
  return Object.keys(TOOL_SINKS)
    .filter(
      (name) =>
        TOOL_SINKS[name]!.ownAccount === true &&
        TOOL_SINKS[name]!.sink === 'net.read' &&
        (TOOL_SINKS[name] as HostSink & { hosts: readonly string[] }).hosts.every((host) =>
          hosts.includes(host),
        ),
    )
    .sort();
}

export function grantWords(scope: { tools?: unknown } | null | undefined): string | null {
  const tools = Array.isArray(scope?.tools) ? scope.tools : [];
  return tools.length
    ? tools.map((tool) => CONNECTOR_WORDS[tool] ?? `use ${tool}`).join(' and ')
    : null;
}

export function toolCallLabels(
  name: string,
  crossing: Crossing | null | undefined,
  labels: LabelsInput | null | undefined,
  args?: ToolArgs | null,
): CallLabels {
  const run: CallLabels = {
    ...normalizeLabel(labels),
    sources: Array.isArray(labels?.sources) ? labels.sources : [],
  };
  if (TOOL_SINKS[name]?.via === 'computer') {
    return computerStepClass(args?.action as StepAction) === 'private'
      ? {
          ...joinLabels(run, { integrity: run.integrity, confidentiality: 'private' }),
          sources: run.sources,
        }
      : run;
  }
  const entry = TOOL_SINKS[name];
  const steered =
    run.integrity === 'untrusted' && crossing?.hasQuery === true && entry?.hosts === 'argument';
  return steered
    ? {
        ...joinLabels(run, { integrity: 'untrusted', confidentiality: 'private' }),
        sources: run.sources,
      }
    : run;
}

export function toolCallCopy(
  name: string,
  args: ToolArgs | null | undefined,
  crossing: Crossing | null | undefined,
): ToolCallCopy | null {
  if (TOOL_SINKS[name]?.via === 'home_assistant') return callWords(checkHomeArgs(args));
  if (Object.hasOwn(CONNECTOR_WORDS, name))
    return { words: CONNECTOR_WORDS[name]!, grant: sentence(CONNECTOR_WORDS[name]!) };
  if (TOOL_SINKS[name]?.via !== 'computer') return null;
  const words = computerCallWords(args?.action, crossing as ComputerCrossing | null | undefined);
  return words ? { words } : null;
}
