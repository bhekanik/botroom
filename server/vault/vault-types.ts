import type { Sealed } from './provider-keys.ts';

export type SecretField = { name: string; label: string; secret: boolean };

export type StoredFields = [SecretField, ...SecretField[]];

export type ServerCredentialUse = 'starling_read';

export type DeclaredUse = {
  hosts: string[];
  commands: string[];
  serverConnector?: ServerCredentialUse;
};

export type DeclaredUseInput = { hosts?: unknown; commands?: unknown };

export type SecretRow = {
  id: string;
  account: string;
  name: string;
  label: string;
  purpose: string;
  fields: string;
  uses: string;
  bots: string;
  version: number;
  created: number;
  updated: number;
  lastUsed: number | null;
};

export type SecretIdentity = Pick<SecretRow, 'id' | 'account' | 'name'>;

export type RetiredRow = Sealed & {
  id: string;
  account: string;
  secretId: string;
  name: string;
  field: string;
  secret: number;
  until: number;
};

export type VaultAuditRow = {
  id: number;
  created: number;
  event: string;
  name: string;
  botId: string | null;
  chatId: string | null;
  jobId: string | null;
  detail: string;
};

export type AuditContext = {
  botId?: string | null;
  chatId?: string | null;
  jobId?: string | null;
  detail?: string;
};

export type SecretView = {
  id: string;
  name: string;
  label: string;
  purpose: string;
  fields: StoredFields;
  use: DeclaredUse;
  botIds: string[];
  allBots: boolean;
  created: number;
  updated: number;
  lastUsed: number | null;
  readable: boolean;
};

export type SecretRef = { index: number; length: number; name: string; field: string | null };

export type SubmittedValues = Record<string, unknown> | null | undefined;

export type SecretSave = {
  name: unknown;
  label?: string;
  purpose?: string;
  fields?: unknown;
  use?: DeclaredUseInput | null;
  botId?: string | null;
};

export type SecretAdd = {
  name: unknown;
  label: unknown;
  purpose?: unknown;
  fields?: unknown;
  use?: DeclaredUseInput | null;
  botIds?: unknown;
  allBots?: unknown;
  knownBotIds?: readonly string[] | null;
};

export type SecretUpdate = {
  botIds?: unknown;
  allBots?: unknown;
  use?: DeclaredUseInput | null;
  knownBotIds?: readonly string[] | null;
};

export type BotUse = { account: string; botId: string };

export type Redactor = ((input: string) => string) & { trimTail: (input: string) => string };

export type SecretState = 'absent' | 'active';

export type SecretEvent = 'save' | 'add' | 'replace' | 'allow' | 'update' | 'remove';
