import type { Approval, PolicyCard, WorkspaceState } from '@/data';
import { botIntent } from '../../../../contracts/display/bot-intent.ts';

export function plainAction(approval: Approval): string {
  return (
    botIntent(approval.payload.details) ||
    `One ${approval.payload.kind.replace('_', ' ') || 'computer'} action`
  );
}

const POLICY_TITLES: Record<string, string> = {
  knowledge: 'Share this note with the workspace?',
  access: 'Change this access?',
  rule: 'Save this permission rule?',
  narrowing: 'Add this folder rule?',
  preference: 'Change this preference?',
  job: 'Run this queued action?',
};
export type RoleChange = { botId: string; name: string; before: string; after: string };

export function roleChange(card: PolicyCard, bots: WorkspaceState['bots']): RoleChange | null {
  const change = card.payload.kind === 'preference' ? card.payload.change : null;
  if (!change || typeof change !== 'object') return null;
  const { botId, setting, value } = change as Record<string, unknown>;
  if (setting !== 'responsibility' || typeof value !== 'string' || typeof botId !== 'string')
    return null;
  const target = bots.find((bot) => bot.id === botId);
  return target
    ? { botId, name: target.name, before: target.instructions ?? '', after: value }
    : { botId, name: 'a bot', before: '', after: value };
}

export function policyTitle(card: PolicyCard, role: RoleChange | null = null): string {
  const kind = card.payload.kind;
  if (role) return `Change ${role.name}’s instructions?`;
  if (kind === 'secret_fill')
    return `Fill “${card.payload.label || card.payload.credential}” on ${card.payload.host}?`;
  return Object.hasOwn(POLICY_TITLES, kind) ? POLICY_TITLES[kind]! : 'Run this action?';
}

export function policyRecordWords(card: PolicyCard, bots: WorkspaceState['bots']): string {
  const role = roleChange(card, bots);
  return role
    ? `change ${role.name}’s instructions`
    : policyTitle(card).replace(/\?$/, '').toLowerCase();
}
