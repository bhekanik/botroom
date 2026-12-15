import { required, HOME_WORKSPACE } from '../access/index.ts';
import { secretRefs } from '../vault/index.ts';
import { validateTabsJob } from '../../workers/protocol/browser-tabs.ts';
import type { TabsJob as BrowserTabsJob } from '../../workers/protocol/browser-tabs.ts';
import { validateConnectorJob } from '../../workers/protocol/connector-registry.ts';
import { validateT3CodeJob } from '../../workers/protocol/t3-code.ts';
import type { T3CodeJob } from '../../workers/protocol/t3-code.ts';

export type Engine = 'codex' | 'claude';
type JobFields = {
  dependsOn: string[];
  workerId: string;
  command: string;
  args: string[];
  requiresAuth: boolean;
  intent: string;
  cwd: string;
  timeoutMs: number;
  path: string;
  engine: Engine;
  prompt: string;
  model: string;
  action: 'read' | 'write' | 'list';
  data: string;
  cli: string;
  operation: string;
  account: string;
  params: unknown;
  preview: ConnectorWritePreview;
  hosts: string[];
  browser: string;
  mode: 'chrome_metadata_v1';
};
type ConnectorWritePreview = {
  summary: string;
  done: string;
  route: string;
  changes: { cell: string; before: string; after: string }[];
  more: number;
};
type JobOfKind<
  Kind extends string,
  Has extends keyof JobFields,
  May extends keyof JobFields = never,
> = { kind: Kind; workspaceId: string } & Pick<JobFields, Has> &
  Partial<Pick<JobFields, May>> & { [Name in Exclude<keyof JobFields, Has | May>]?: undefined };
export type CommandJob = JobOfKind<
  'command',
  'command' | 'args' | 'requiresAuth',
  'dependsOn' | 'workerId'
>;
export type ShellJob = JobOfKind<
  'shell',
  'workerId' | 'command' | 'timeoutMs',
  'dependsOn' | 'intent' | 'cwd'
>;
export type PageJob = JobOfKind<'page', 'workerId' | 'path', 'dependsOn'>;
export type AgentJob = JobOfKind<'agent', 'engine' | 'prompt', 'dependsOn' | 'workerId' | 'model'>;
export type FileJob = JobOfKind<'file', 'action' | 'path', 'dependsOn' | 'workerId' | 'data'>;
export type ConnectorJob = JobOfKind<
  'connector',
  'workerId' | 'cli' | 'operation' | 'account' | 'params',
  'preview'
>;
export type TabsJob = JobOfKind<'browser_tabs', 'workerId' | 'hosts', 'browser' | 'mode'> &
  BrowserTabsJob;
export type T3CodeJobInput = {
  kind: 't3_code';
  workspaceId: string;
  workerId: string;
} & T3CodeJob & {
    dependsOn?: undefined;
    command?: undefined;
    args?: undefined;
    requiresAuth?: undefined;
    intent?: undefined;
    cwd?: undefined;
    timeoutMs?: undefined;
    path?: undefined;
    engine?: undefined;
    data?: undefined;
    cli?: undefined;
    operation?: undefined;
    account?: undefined;
    params?: undefined;
    preview?: undefined;
    hosts?: undefined;
    browser?: undefined;
    mode?: undefined;
  };
export type JobInput =
  | CommandJob
  | ShellJob
  | PageJob
  | AgentJob
  | FileJob
  | ConnectorJob
  | TabsJob
  | T3CodeJobInput;
export type JobKind = JobInput['kind'];
export type JobRequest = {
  kind: JobKind;
  timeoutMs?: number;
  workspaceId?: unknown;
  workerId?: unknown;
  dependsOn?: unknown;
  command?: unknown;
  args?: unknown;
  requiresAuth?: unknown;
  intent?: unknown;
  cwd?: unknown;
  path?: unknown;
  engine?: unknown;
  action?: unknown;
  prompt?: unknown;
  model?: unknown;
  data?: unknown;
  cli?: unknown;
  operation?: unknown;
  account?: unknown;
  params?: unknown;
  preview?: unknown;
  hosts?: unknown;
  browser?: unknown;
  mode?: unknown;
  project?: unknown;
  threadId?: unknown;
  provider?: unknown;
  options?: unknown;
  worktree?: unknown;
  branch?: unknown;
  title?: unknown;
  generateTitle?: unknown;
  messages?: unknown;
  limit?: unknown;
};
type JobDraft = {
  kind: JobKind;
  workspaceId: string;
  dependsOn?: string[];
  workerId?: string;
  command?: string;
  intent?: string;
  cwd?: string;
  timeoutMs?: number;
  path?: string;
  model?: string;
  data?: string;
};

export const name = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(value);
export const jobWrites = (input: { kind: unknown; action?: unknown }) =>
  input.kind === 'file' ? input.action === 'write' : input.kind !== 'page';
export const pinned = (input: { kind: unknown }) => input.kind === 'shell' || input.kind === 'page';
export const pinnedText = (input: JobInput) =>
  input.kind === 'page' ? `Read ${input.path} to publish it as a page` : input.command;
export function validateJob(input: JobRequest): JobInput {
  if (
    !input ||
    !['command', 'agent', 'file', 'shell', 'page', 'connector', 'browser_tabs', 't3_code'].includes(
      input.kind,
    )
  )
    throw new Error('Choose a command, native agent, workspace file, page or computer shell job.');
  if (input.kind === 'connector') {
    if (!input.workerId) throw new Error('Choose the computer to read from.');
    return {
      kind: 'connector',
      workspaceId: HOME_WORKSPACE,
      workerId: required(input.workerId, 'Worker ID', 160),
      ...validateConnectorJob(input),
    };
  }
  if (input.kind === 'browser_tabs') {
    if (!input.workerId) throw new Error('Choose the computer to read tabs from.');
    return {
      kind: 'browser_tabs',
      workspaceId: HOME_WORKSPACE,
      workerId: required(input.workerId, 'Worker ID', 160),
      ...validateTabsJob(input),
    };
  }
  if (input.kind === 't3_code') {
    if (!input.workerId) throw new Error('Choose the computer to run T3 Code on.');
    const t3 = validateT3CodeJob(input);
    const result = {
      kind: 't3_code' as const,
      workspaceId: HOME_WORKSPACE,
      workerId: required(input.workerId, 'Worker ID', 160),
      ...t3,
    };
    if (JSON.stringify(result).includes('{{secret:'))
      throw new Error(
        'Secrets can be used in computer commands only, not in configured commands, files or native agent prompts.',
      );
    return result;
  }
  const workspaceId =
    input.kind === 'shell'
      ? (input.workspaceId ?? HOME_WORKSPACE)
      : pinned(input)
        ? HOME_WORKSPACE
        : input.workspaceId;
  if (
    !name(workspaceId) &&
    !(workspaceId === HOME_WORKSPACE && ['agent', 'shell', 'page'].includes(input.kind))
  )
    throw new Error('Choose a configured workspace ID.');
  const result: JobDraft = { kind: input.kind, workspaceId };
  if (input.dependsOn !== undefined) {
    if (
      !Array.isArray(input.dependsOn) ||
      input.dependsOn.length > 8 ||
      input.dependsOn.some((id) => !name(id))
    )
      throw new Error('Dependencies must be at most eight existing job IDs.');
    result.dependsOn = [...new Set(input.dependsOn)];
  }
  if (input.workerId) result.workerId = required(input.workerId, 'Worker ID', 160);
  if (input.kind === 'command') {
    if (!name(input.command)) throw new Error('Choose an owner-configured command name.');
    if (
      !Array.isArray(input.args) ||
      input.args.length > 100 ||
      input.args.some(
        (arg) => typeof arg !== 'string' || arg.length > 8000 || arg.includes('\0'),
      ) ||
      JSON.stringify(input.args).length > 24000
    ) {
      throw new Error('Arguments must be a bounded array of strings.');
    }
    Object.assign(result, {
      command: input.command,
      args: input.args,
      requiresAuth: input.requiresAuth === true,
    });
  } else if (input.kind === 'shell') {
    if (
      typeof input.command !== 'string' ||
      !input.command.trim() ||
      input.command.length > 16000 ||
      input.command.includes('\0')
    )
      throw new Error('A shell command is one string of at most 16,000 characters.');
    if (!result.workerId) throw new Error('Choose the computer to run this command on.');
    result.command = input.command;
    if (input.intent !== undefined) {
      if (
        typeof input.intent !== 'string' ||
        !input.intent.trim() ||
        input.intent.length > 200 ||
        input.intent.includes('\0')
      )
        throw new Error('Describe what this command will do in one short sentence.');
      result.intent = input.intent.replace(/\s+/g, ' ').trim();
      if (!result.intent)
        throw new Error('Describe what this command will do in one short sentence.');
    }
    if (input.workspaceId !== undefined) {
      if (
        typeof input.workspaceId !== 'string' ||
        !/^[A-Za-z0-9._-]{1,120}$/.test(input.workspaceId)
      )
        throw new Error('workspaceId must be a valid workspace identifier.');
      result.workspaceId = input.workspaceId;
    }
    if (input.cwd !== undefined) {
      if (
        typeof input.cwd !== 'string' ||
        !/^(\/|~(\/|$))/.test(input.cwd) ||
        input.cwd.length > 4096 ||
        input.cwd.includes('\0')
      )
        throw new Error('cwd must be an absolute or ~/ folder.');
      result.cwd = input.cwd;
    }
    const timeoutMs = input.timeoutMs ?? 120_000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600_000)
      throw new Error('timeoutMs must be between 1,000 and 600,000.');
    result.timeoutMs = timeoutMs;
  } else if (input.kind === 'page') {
    if (!result.workerId) throw new Error('Choose the computer to read the page from.');
    if (
      typeof input.path !== 'string' ||
      !input.path.trim() ||
      input.path.length > 1000 ||
      /[\0\\]/.test(input.path)
    )
      throw new Error('Give a path inside the bot’s home folder.');
    result.path = input.path.trim();
  } else if (input.kind === 'agent') {
    if (!(['codex', 'claude'] as unknown[]).includes(input.engine))
      throw new Error('Choose Codex or Claude Code.');
    Object.assign(result, {
      engine: input.engine,
      prompt: required(input.prompt, 'Prompt', 24000),
    });
    if (input.model) result.model = required(input.model, 'Model', 120);
  } else {
    if (!(['read', 'write', 'list'] as unknown[]).includes(input.action))
      throw new Error('Choose read, write or list.');
    const path = required(input.path, 'Relative workspace path', 1000);
    if (
      path.startsWith('/') ||
      path.includes('\\') ||
      path.includes('\0') ||
      path.split('/').includes('..')
    )
      throw new Error('File path must stay inside the authorized workspace.');
    Object.assign(result, { action: input.action, path });
    if (input.action === 'write') {
      if (
        typeof input.data !== 'string' ||
        input.data.length > 350000 ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.data) ||
        Buffer.from(input.data, 'base64').length > 262144
      )
        throw new Error('File data must be base64, at most 256 KiB.');
      result.data = input.data;
    }
  }
  if (input.kind !== 'shell' && JSON.stringify(result).includes('{{secret:'))
    throw new Error(
      'Secrets can be used in computer commands only, not in configured commands, files or native agent prompts.',
    );
  if (input.kind === 'shell') secretRefs(result.command!);
  if (Buffer.byteLength(JSON.stringify(result)) > 384 * 1024)
    throw new Error('Job payload exceeds the bounded worker transport size.');
  return result as JobInput;
}

const DEFAULT_AUTH_COMMANDS = new Set(['gh', 'ms-todo', 'mxr']);
export function commandRequiresAuth(command: string): boolean {
  if (DEFAULT_AUTH_COMMANDS.has(command)) return true;
  const extra = process.env.BOTROOM_AUTH_COMMANDS;
  return Boolean(
    extra &&
    extra
      .split(',')
      .map((entry) => entry.trim())
      .includes(command),
  );
}
