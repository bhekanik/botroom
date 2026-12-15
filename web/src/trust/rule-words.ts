import type { PolicyRule } from '@/data';
import { REVIEW_COPY } from './copy';

export const DECISIONS = [
  { value: 'allow', label: 'Allow without asking' },
  { value: 'ask', label: 'Always ask' },
  { value: 'deny', label: 'Deny' },
];
export const COMMAND_DECISIONS = DECISIONS.filter((option) => option.value !== 'deny');
export const decisionWords = (decision: string) =>
  DECISIONS.find((option) => option.value === decision)?.label ?? decision;

const ACTION_WORDS: Record<string, string> = {
  inspect: 'Look something up in Botroom',
  preference: 'Change a preference',
  memory: 'Save to memory',
  bot_create: 'Create a bot',
  delegate: 'Message another bot',
  schedule: 'Set up a schedule',
  file_read: 'Read a file on a computer',
  file_list: 'List a folder on a computer',
  file_write: 'Change a file on a computer',
  command: 'Run a set-up tool on a computer',
  native: 'Use a coding agent on a computer',
  cloud: 'Use a bot computer',
  shell: 'Run a shell command',
  computer_run: 'Run a command on a computer',
  web_read: 'Read a web page',
  connector_write: 'Change something in an app',
  connector_create: 'Create something in an app',
  home_control: 'Control your home',
  permission_proposal: 'Suggest a permission',
  authority_proposal: 'Suggest access',
};
export const actionWords = (action: string) =>
  ACTION_WORDS[action] ?? action.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

type RuleBody = PolicyRule['rule'] & {
  program?: unknown;
  command?: unknown;
  hostPath?: unknown;
  exact?: unknown;
};

export function commandPattern(rule: RuleBody): string {
  const parts: string[] = [];
  if (Array.isArray(rule.hosts))
    parts.push(
      `HTTPS ${Array.isArray(rule.methods) ? rule.methods.join('/') || 'no read methods' : 'no read methods'} · ${rule.hosts.join(', ')}`,
    );
  if (typeof rule.command === 'string')
    parts.push(
      rule.exact === true ? `Exactly “${rule.command}”` : `Command starts with “${rule.command}”`,
    );
  if (typeof rule.program === 'string') parts.push(`Program ${rule.program}`);
  if (typeof rule.hostPath === 'string') parts.push(`In ${rule.hostPath}`);
  return parts.join(' · ') || 'Every command';
}

export function ruleWhere(rule: PolicyRule['rule']): string {
  if (rule.action === 'computer_run') return commandPattern(rule);
  const parts = [
    rule.workspaceId,
    rule.path ?? (rule.pathPrefix ? `${rule.pathPrefix}/…` : null),
    rule.resource,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Everywhere';
}

export const ruleSummary = (rule: PolicyRule['rule']) =>
  `${actionWords(rule.action)} · ${decisionWords(rule.decision)} · ${ruleWhere(rule)}`;

export const PATTERNS = REVIEW_COPY.patternKinds;
