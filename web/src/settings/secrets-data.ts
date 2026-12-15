import type { SecretAdd, VaultRead } from '../../../contracts/generated/client.generated.mjs';

export type Vault = VaultRead;
export type SecretRow = Vault['secrets'][number];
export type AuditRow = Vault['audit'][number];
export const vaultKey = ['vault'] as const;

const EVENTS: Record<string, string> = {
  starling_approved: 'Allowed Starling reads with',
  starling_revoked: 'Revoked Starling reads with',
  requested: 'Asked for',
  saved: 'You saved',
  replaced: 'You replaced',
  deleted: 'You deleted',
  scope_changed: 'Bots changed for',
  use_changed: 'Where it can be used changed for',
  used: 'Used',
  use_asked: 'Held for approval',
};
export function auditLine(row: AuditRow): string {
  const verb = Object.hasOwn(EVENTS, row.event) ? EVENTS[row.event] : row.event;
  const who = row.botName && ['requested', 'used'].includes(row.event) ? ` · ${row.botName}` : '';
  return `${verb} ${row.name}${who}`;
}
export const hostsAndCommands = (use: SecretRow['use']): string =>
  [...use.hosts, ...use.commands.map((command) => `${command} (program)`)].join(', ') ||
  'Nothing declared, so every use asks you';
export const splitList = (value: string): string[] => [
  ...new Set(
    value
      .split(/[\s,]+/)
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  ),
];
export const splitPrograms = (value: string): string[] => [
  ...new Set(
    value
      .split(/[\s,]+/)
      .map((item) => item.trim())
      .filter(Boolean),
  ),
];

export const SECRET_NAME = /^[a-z][a-z0-9_]{0,47}$/;
export function nameFromLabel(label: string): string {
  const slug = label
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!slug) return '';
  return (/^[a-z]/.test(slug) ? slug : `secret_${slug}`).slice(0, 48).replace(/_+$/, '');
}

export type SecretKind = 'key' | 'login';
export const KIND_FIELDS = {
  key: undefined,
  login: [
    { name: 'username', label: 'Username', secret: false },
    { name: 'password', label: 'Password', secret: true },
  ],
} satisfies Record<SecretKind, SecretAdd['fields']>;
