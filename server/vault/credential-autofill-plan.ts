import type { DatabaseSync } from 'node:sqlite';
import { validateFields } from './vault.ts';
import type { DeclaredUse, DeclaredUseInput, SecretField } from './vault.ts';

export type CredentialRequestStatus = 'pending' | 'saved' | 'cancelled' | 'expired';
export type CredentialRequestEvent = 'save' | 'allow' | 'cancel' | 'stop' | 'invalidate';
export type CredentialRetention = 'until_removed' | 'one_time';
export type RequestField = SecretField & { hint?: string };
export type HowTo = { url: string; steps: string[] };

export type CredentialAutoFillStep =
  | { op: 'fill'; field: string; target: string }
  | { op: 'click'; target: string };

export type CredentialAutoFill = {
  jobId: string;
  host: string;
  steps: CredentialAutoFillStep[];
};

export type CredentialAutoFillResult = {
  status: 'completed' | 'failed' | 'host_mismatch' | 'unavailable';
  stepsCompleted: number;
  totalSteps: number;
  url?: string | null;
  title?: string | null;
  signIn?: boolean;
  needs?: string | null;
  mfaPrompt?: boolean;
  text?: string | null;
  controls?: { tag: string; role: string | null; text: string; name: string | null }[];
  error?: string | null;
  nextHint?: string | null;
};

export type RequestRow = {
  id: string;
  chatId: string;
  requestKey: string;
  fingerprint: string;
  runId: string;
  rootRunId: string;
  deadline: number;
  account: string;
  botId: string;
  kind: string;
  payload: string;
  status: CredentialRequestStatus;
  actionId: string | null;
  autoFillResult?: string | null;
  created: number;
};

export type RequestPayload = {
  name: string;
  label: string;
  purpose: string;
  fields: RequestField[];
  use: DeclaredUse;
  howTo?: HowTo | null;
  retention?: CredentialRetention;
  autoFill?: CredentialAutoFill | null;
};

export type CredentialRequestInput = {
  name?: unknown;
  label?: unknown;
  purpose?: unknown;
  fields?: unknown;
  use?: DeclaredUseInput | null;
  howTo?: unknown;
  retention?: unknown;
  autoFill?: unknown;
};

export type ActiveRun = { id: string; rootRunId: string; chatId: string; deadline: number };

export type CredentialRequestView = {
  id: string;
  chatId: string;
  botId: string;
  kind: string;
  status: CredentialRequestStatus;
  name: string;
  label: string;
  purpose: string;
  fields: RequestField[];
  use: DeclaredUse;
  howTo: HowTo | null;
  retention: CredentialRetention;
  autoFillArmed?: boolean;
  fingerprint: string;
  created: number;
  deadline: null;
  delivery: string | null | undefined;
};

export type CredentialAutoFillPlan = {
  id: string;
  chatId: string;
  account: string;
  botId: string;
  name: string;
  retention: CredentialRetention;
  use: DeclaredUse;
  autoFill: CredentialAutoFill;
};

export type AlreadyAvailable = {
  status: 'already_available';
  name: string;
  fields: string[];
  notice: string;
};

export type CredentialAnswer = {
  id: string;
  chatId: string;
  fingerprint: unknown;
  actionId: unknown;
  action: unknown;
  values?: Record<string, unknown> | null;
};

export type RequestChat = { botId: string; lineage: string[] };
export type RequestStore = { db: DatabaseSync; chat(chatId: string): RequestChat };
export type RequestPolicy = {
  decide(request: { action: string; resource: string }, lineage: string[]): { decision: string };
};
export type RequestPrivacy = {
  canSeeChat(account: string, chatId: string): boolean;
  ownsBot(account: string, botId: string): boolean;
};
export type RequestContinuations = { cancelExternal(kind: string, referenceId: string): unknown };

const MARKUP = /<\/?[a-z!?]/i;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

export function assertPlainObject(
  value: unknown,
  keys: string[],
): asserts value is Record<string, unknown> {
  if (!isPlainObject(value) || Object.keys(value).some((key) => !keys.includes(key)))
    throw new Error('Unsupported credential request fields.');
}

function plain(value: unknown, label: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new Error(`${label} is 1 to ${max} characters.`);
  if (MARKUP.test(value) || CONTROL.test(value))
    throw new Error(`${label} is plain text, with no markup or line breaks.`);
  return value.trim();
}

function cleanText(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new Error(`${label} is 1 to ${max} characters.`);
  if (CONTROL.test(value)) throw new Error(`${label} cannot contain control characters.`);
  return value.trim();
}

export function validateHowTo(howTo: unknown): HowTo | null {
  if (howTo == null) return null;
  assertPlainObject(howTo, ['url', 'steps']);
  let url = null;
  try {
    if (typeof howTo.url === 'string' && howTo.url.length <= 500) url = new URL(howTo.url);
  } catch {}
  if (!url || url.protocol !== 'https:' || url.username || url.password)
    throw new Error(
      'A how-to link is an https:// address of at most 500 characters, with no user name or password in it.',
    );
  if (!Array.isArray(howTo.steps) || howTo.steps.length < 1 || howTo.steps.length > 4)
    throw new Error('A how-to has one to four steps.');
  return { url: url.href, steps: howTo.steps.map((step) => plain(step, 'A how-to step', 160)) };
}

export function validateRequestFields(fields: unknown, label?: string): RequestField[] {
  if (!Array.isArray(fields)) return validateFields(fields, label);
  const defs = validateFields(
    fields.map((f) => {
      if (!isPlainObject(f)) return f;
      const { hint: _hint, ...rest } = f;
      return rest;
    }),
    label,
  );
  const hints = fields.map((f) =>
    Object.hasOwn(f, 'hint') && f.hint != null ? plain(f.hint, 'A field hint', 80) : null,
  );
  return defs.map((def, i) => (hints[i] ? { ...def, hint: hints[i] } : def));
}

export function hostCoveredByDeclared(hosts: readonly string[], host: string): boolean {
  const target = host.toLowerCase().replace(/\.$/, '');
  return hosts.some((entry) => {
    const rule = entry.trim().toLowerCase().replace(/\.$/, '');
    if (!rule) return false;
    if (rule.startsWith('*.')) {
      const suffix = rule.slice(2);
      return target !== suffix && target.endsWith(`.${suffix}`);
    }
    return target === rule;
  });
}

export function validateRetention(value: unknown): CredentialRetention {
  if (value == null) return 'until_removed';
  if (value === 'until_removed' || value === 'one_time') return value;
  throw new Error('Retention must be "until_removed" or "one_time".');
}

export function validateAutoFill(
  value: unknown,
  fields: readonly SecretField[],
  use: DeclaredUse,
): CredentialAutoFill | null {
  if (value == null) return null;
  if (
    !isPlainObject(value) ||
    Object.keys(value).some((k) => !['jobId', 'host', 'steps'].includes(k))
  )
    throw new Error('Unsupported autoFill fields.');
  const jobId = cleanText(value.jobId, 'autoFill.jobId', 200);
  const rawHost = cleanText(value.host, 'autoFill.host', 253).toLowerCase().replace(/\.$/, '');
  if (!HOST.test(rawHost)) throw new Error('autoFill.host must be a valid hostname.');
  if (!hostCoveredByDeclared(use.hosts, rawHost))
    throw new Error(`autoFill.host (${rawHost}) must be covered by use.hosts.`);
  if (!Array.isArray(value.steps) || value.steps.length < 1 || value.steps.length > 6)
    throw new Error('autoFill.steps must have 1 to 6 steps.');
  const fieldNames = new Set(fields.map((f) => f.name));
  const steps: CredentialAutoFillStep[] = value.steps.map((raw) => {
    if (!isPlainObject(raw)) throw new Error('Each autoFill step must be an object.');
    if (raw.op === 'fill') {
      if (Object.keys(raw).some((k) => !['op', 'field', 'target'].includes(k)))
        throw new Error('Unsupported autoFill fill step fields.');
      const field = cleanText(raw.field, 'autoFill step field', 32);
      if (!fieldNames.has(field))
        throw new Error(`autoFill step field “${field}” is not in fields.`);
      const target = cleanText(raw.target, 'autoFill step target', 200);
      return { op: 'fill', field, target };
    }
    if (raw.op === 'click') {
      if (Object.keys(raw).some((k) => !['op', 'target'].includes(k)))
        throw new Error('Unsupported autoFill click step fields.');
      const target = cleanText(raw.target, 'autoFill step target', 200);
      return { op: 'click', target };
    }
    throw new Error('autoFill step op must be "fill" or "click".');
  });
  return { jobId, host: rawHost, steps };
}
