import { validateRulePattern } from '../computers/index.ts';
import { WORKSPACE_OWNER, required } from '../access/index.ts';
import { EFFECTS, canonicalPath } from './effects.ts';
import type {
  RuleRow,
  UncheckedFields,
  PolicyJob,
  PolicyRule,
  EffectAction,
  Effect,
} from './policy-records.ts';

export type StoredRuleRow = Omit<RuleRow, 'rule'> & { rule: string };
export function object(value: unknown, allowed: string[]): asserts value is UncheckedFields {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !allowed.includes(k))
  )
    throw new Error('Unsupported policy fields.');
}
export const commandRules = (relevant: RuleRow[], botId: string | undefined) =>
  relevant.filter(
    (r) =>
      r.rule.action === 'computer_run' &&
      !r.rule.hosts &&
      (!r.rule.exact || r.rule.botId === botId),
  );
export function exactCommandRule(job: PolicyJob): PolicyRule | null {
  if ((job.requester ?? WORKSPACE_OWNER) !== WORKSPACE_OWNER) return null;
  try {
    return validateRule({
      scope: 'bot',
      botId: job.botId,
      action: 'computer_run',
      decision: 'allow',
      command: job.input.command,
      exact: true,
    });
  } catch {
    return null;
  }
}
export function validateRule(input: unknown): PolicyRule {
  object(input, [
    'scope',
    'botId',
    'action',
    'decision',
    'workspaceId',
    'path',
    'pathPrefix',
    'resource',
    'program',
    'command',
    'hostPath',
    'exact',
    'hosts',
    'methods',
    'account',
  ]);
  if (
    !['global', 'bot'].includes(input.scope as string) ||
    !['allow', 'ask', 'deny'].includes(input.decision as string) ||
    !Object.hasOwn(EFFECTS, input.action as string)
  )
    throw new Error('Choose a known scope, action and Allow/Ask/Deny.');
  const rule = { scope: input.scope, action: input.action, decision: input.decision } as PolicyRule;
  if (input.scope === 'bot' && !input.botId) throw new Error('A local rule requires its bot.');
  if (input.botId !== undefined) rule.botId = required(input.botId, 'Bot ID', 160);
  if (
    ['program', 'command', 'hostPath', 'exact', 'hosts', 'methods', 'account'].some(
      (key) => input[key] !== undefined,
    ) &&
    input.action !== 'computer_run'
  )
    throw new Error('Program, command and folder patterns apply to computer commands only.');
  if (input.action === 'computer_run') {
    validateRulePattern(rule, input);
    if (rule.decision === 'allow' && !rule.program && !rule.command && !rule.hostPath)
      throw new Error('“Allow without asking” needs a program, command or folder pattern.');
  }
  for (const key of ['workspaceId', 'resource', 'path', 'pathPrefix'] as const)
    if (input[key] !== undefined) {
      if (!EFFECTS[input.action as EffectAction].fields.includes(key))
        throw new Error(`${key} is not enforceable for ${input.action}.`);
      rule[key] = key.startsWith('path')
        ? canonicalPath(input[key])
        : required(input[key], key, 160);
      if (/[*?]/.test(rule[key])) throw new Error('Wildcards are not supported.');
    }
  if (rule.path && rule.pathPrefix)
    throw new Error('Choose an exact path or a directory prefix, not both.');
  if (rule.action.startsWith('file_') && (!rule.workspaceId || (!rule.path && !rule.pathPrefix)))
    throw new Error('File rules require a workspace and exact path or directory prefix.');
  if (
    rule.decision === 'ask' &&
    ![
      'file_read',
      'file_write',
      'file_list',
      'command',
      'native',
      'preference',
      'computer_run',
    ].includes(rule.action)
  )
    throw new Error(
      'Ask is supported for typed files, configured/native jobs and preferences only. Schedules retain their separate exact review. Use Deny or the existing grant boundary for other classes.',
    );
  if (
    rule.decision === 'allow' &&
    ![
      'file_read',
      'file_list',
      'file_write',
      'preference',
      'inspect',
      'memory',
      'computer_run',
      'web_read',
    ].includes(rule.action)
  )
    throw new Error(
      'Standing Allow is unsupported for opaque or authority-changing actions. Existing worker grants remain separate.',
    );
  return rule;
}
export function validateEffect(input: unknown): Effect {
  object(input, ['action', 'workspaceId', 'resource', 'path', 'command', 'cwd']);
  if (!Object.hasOwn(EFFECTS, input.action as string)) throw new Error('Unknown action.');
  if (input.action === 'computer_run') {
    if (typeof input.command !== 'string' || !input.command.trim() || input.command.length > 16000)
      throw new Error('Computer commands need the exact command text.');
    if (
      input.workspaceId !== undefined ||
      input.resource !== undefined ||
      input.path !== undefined ||
      (input.cwd !== undefined && typeof input.cwd !== 'string')
    )
      throw new Error('Field is not enforceable for this action.');
    return {
      action: 'computer_run',
      command: input.command,
      ...(input.cwd ? { cwd: input.cwd as string } : {}),
    };
  }
  if (input.cwd !== undefined || input.command !== undefined)
    throw new Error('Field is not enforceable for this action.');
  const effect: Effect = { action: input.action as EffectAction };
  for (const key of ['workspaceId', 'resource', 'path'] as const)
    if (input[key] !== undefined) {
      if (!EFFECTS[input.action as EffectAction].fields.includes(key))
        throw new Error('Field is not enforceable for this action.');
      effect[key] = key === 'path' ? canonicalPath(input[key]) : required(input[key], key, 160);
    }
  if ((input.action as string).startsWith('file_') && (!effect.workspaceId || !effect.path))
    throw new Error('File effects require a workspace and path.');
  if (
    ['command', 'native'].includes(input.action as string) &&
    (!effect.workspaceId || !effect.resource)
  )
    throw new Error('Host effects require a workspace and configured resource.');
  return effect;
}
export const matches = (r: PolicyRule, e: Effect) =>
  r.action === e.action &&
  (['workspaceId', 'resource', 'path'] as const).every(
    (k) => r[k] === undefined || r[k] === e[k],
  ) &&
  (r.pathPrefix === undefined ||
    e.path === r.pathPrefix ||
    r.pathPrefix === '.' ||
    e.path?.startsWith(`${r.pathPrefix}/`));
export const decodeRule = (row: StoredRuleRow): RuleRow => ({
  ...row,
  rule: JSON.parse(row.rule) as PolicyRule,
});
