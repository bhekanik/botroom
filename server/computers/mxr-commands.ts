import type { Word } from './shell-lexer.ts';

export const MXR_REVIEWED_NOT_SENDS = new Set([
  'read',
  'unread',
  'status',
  'accounts',
  'labels',
  'logs',
  'events',
  'saved',
  'sync',
  'doctor',
  'export',
  'ask',
  'triage',
  'summarize',
  'list',
  'ls',
  'show',
  'get',
  'view',
  'folders',
  'whoami',
  'records',
  'records list',
  'records subscriptions',
  'records show',
  'records ask',
  'records find',
  'records help',
  'drafts',
  'rules',
  'categories',
  'replies',
  'cadence',
  'snippets',
  'signatures',
  'screener',
  'commitments',
  'corrections',
  'todos',
  'todo',
  'desk',
  'attachments',
  'invite',
  'star',
  'unstar',
  'label',
  'unlabel',
  'move',
  'snooze',
  'unsnooze',
  'pin',
  'unpin',
  'reclassify',
  'sweep',
  'undo',
  'route',
  'read-archive',
  'keywords',
  'remind',
]);

const MXR_VALUE_FLAGS = new Set([
  '--account',
  '--format',
  '--limit',
  '--mode',
  '--sort',
  '--verdict',
  '--offset',
  '--label',
  '--search',
  '--since',
  '--until',
  '--max',
  '--view',
  '--from',
  '--to',
  '--cc',
  '--bcc',
  '--subject',
  '--body',
  '--signature',
  '--thread',
  '--sender',
  '--days',
  '--period',
  '--bucket',
]);

const MXR_PURE_READ_VERBS = new Set([
  'search',
  'triage',
  'count',
  'cat',
  'thread',
  'thread-preview',
  'threads',
  'headers',
  'summarize',
  'ask',
  'now',
  'owed',
  'messages',
  'code',
  'arrivals',
  'newsletters',
  'reading',
  'paper-trail',
  'why',
  'notices',
  'updates',
  'deliveries',
  'invites',
  'snoozed',
  'stale',
  'sender',
  'expert',
  'suggest-recipients',
  'whois',
  'briefing',
  'send-time',
  'time',
  'subscriptions',
  'senders',
  'storage',
  'contacts',
  'wrapped',
  'response-time',
  'keys',
  'modes',
  'llm',
  'status',
  'sync',
  'events',
  'activity',
  'history',
  'notify',
  'logs',
  'doctor',
  'jobs',
  'send-outcome',
  'version',
  'help',
  'list',
  'ls',
  'show',
  'get',
  'view',
  'folders',
  'whoami',
]);

const MXR_READ_SUBCOMMANDS: Readonly<Record<string, ReadonlySet<string> | null>> = Object.freeze({
  accounts: new Set(['', 'list', 'addresses', 'status', 'show', 'help']),
  drafts: new Set(['', 'list', 'scheduled', 'recover', 'sync-status', 'show', 'help']),
  records: new Set(['', 'list', 'subscriptions', 'show', 'ask', 'find', 'help']),
  attachments: new Set(['', 'list', 'ls', 'show', 'help']),
  invite: new Set(['show', 'list', 'help']),
  desk: new Set(['', 'list', 'show', 'help']),
  todos: new Set(['', 'list', 'ls', 'show', 'help']),
  todo: new Set(['', 'list', 'ls', 'show', 'help']),
  commitments: new Set(['', 'list', 'find', 'show', 'help']),
  corrections: new Set(['', 'list', 'show', 'help']),
  profile: new Set(['', 'show', 'list', 'help']),
  decisions: new Set(['', 'list', 'show', 'help']),
  saved: new Set(['', 'list', 'ls', 'show', 'get', 'view', 'help']),
  replies: new Set(['', 'list', 'ls', 'show', 'get', 'view', 'help']),
  labels: new Set(['', 'list', 'ls', 'show', 'get', 'view', 'help']),
  categories: new Set(['', 'list', 'ls', 'show', 'get', 'view', 'help']),
  rules: new Set(['', 'list', 'ls', 'show', 'get', 'view', 'history', 'help']),
  cadence: new Set(['', 'list', 'ls', 'show', 'get', 'view', 'help']),
  snippets: new Set(['', 'list', 'ls', 'show', 'get', 'view', 'help']),
  signatures: new Set(['', 'list', 'ls', 'show', 'get', 'view', 'help']),
  screener: new Set(['', 'list', 'ls', 'show', 'get', 'view', 'help']),
  compose: new Set(['models', 'help']),
});

const MXR_COMPOSE_VALUE_FLAGS = new Set([
  '--to',
  '--cc',
  '--bcc',
  '--subject',
  '--body',
  '--from',
  '--account',
  '--signature',
  '--format',
]);
const MXR_COMPOSE_BOOL_FLAGS = new Set(['--yes', '--no-signature']);
const MXR_COMPOSE_BLOCKED_SUBCOMMANDS = new Set(['models', 'assist', 'apply', 'help']);
const EMAIL_RE = /^[^\s@<>,"';:`\\]+@[^\s@<>,"';:`\\]+\.[^\s@<>,"';:`\\]+$/;

export function mxrPositionals(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const text = args[i]!;
    if (text === '--') break;
    if (text.startsWith('-')) {
      if (MXR_VALUE_FLAGS.has(text)) i++;
      continue;
    }
    out.push(text);
  }
  return out;
}

export function mxrWords(words: Word[]): string[] {
  return mxrPositionals(words.map((word) => word.text));
}

export function isMxrReadOnlyArgs(args: readonly string[]): boolean {
  if (!args.length) return false;
  if (args[0] === '--local-read') return args[1] !== undefined;
  if (args.length === 1 && ['--help', '-h', '--version', '-V'].includes(args[0]!)) return true;
  if (args.includes('--rebuild')) return false;
  const [action, sub] = mxrPositionals(args);
  if (!action) return false;
  if (
    (args.includes('--help') || args.includes('-h')) &&
    args.every((arg) => arg === '--help' || arg === '-h' || !arg.startsWith('-'))
  ) {
    return true;
  }
  if (MXR_PURE_READ_VERBS.has(action)) return true;
  const allowedSubs = MXR_READ_SUBCOMMANDS[action];
  if (!allowedSubs) return false;
  if (!sub) return allowedSubs.has('');
  return allowedSubs.has(sub);
}

export type MxrSendTarget = {
  sink: 'net.send';
  dataClass: 'private';
  recipients: string[];
};

export function mxrComposeSendTarget(words: readonly string[]): MxrSendTarget | null {
  if (words[0] !== 'mxr' || words[1] !== 'compose') return null;
  const recipients = new Set<string>();
  const addRecipients = (raw: string | undefined): boolean => {
    if (!raw || !raw.trim()) return false;
    const parts = raw
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);
    if (!parts.length) return false;
    for (const address of parts) {
      if (!EMAIL_RE.test(address)) return false;
      recipients.add(address);
    }
    return true;
  };
  for (let i = 2; i < words.length; i++) {
    const word = words[i]!;
    if (word === '--') return null;
    if (!word.startsWith('-')) {
      if (MXR_COMPOSE_BLOCKED_SUBCOMMANDS.has(word)) return null;
      return null;
    }
    const eq = word.indexOf('=');
    const flag = eq >= 0 ? word.slice(0, eq) : word;
    const inline = eq >= 0 ? word.slice(eq + 1) : undefined;
    if (MXR_COMPOSE_BOOL_FLAGS.has(flag)) {
      if (inline !== undefined) return null;
      continue;
    }
    if (!MXR_COMPOSE_VALUE_FLAGS.has(flag)) return null;
    const value = inline !== undefined ? inline : words[++i];
    if (value === undefined) return null;
    if (flag === '--to' || flag === '--cc' || flag === '--bcc') {
      if (!addRecipients(value)) return null;
    }
  }
  if (!recipients.size) return null;
  return {
    sink: 'net.send',
    dataClass: 'private',
    recipients: [...recipients].sort(),
  };
}
