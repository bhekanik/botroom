import { age } from '@/data';

export type AccessLevel = 'full' | 'ask' | 'off';

export const ACCESS_OPTIONS: { value: AccessLevel; label: string }[] = [
  { value: 'full', label: 'Full access' },
  { value: 'ask', label: 'Ask every time' },
  { value: 'off', label: 'Off' },
];

export const accessLabel = (level: AccessLevel) =>
  ACCESS_OPTIONS.find((o) => o.value === level)?.label ?? 'Off';

export const BOUNDARY_COPY = {
  hard: 'Bot computers here can open any public website over HTTPS without asking. Your network and this computer stay blocked.',
  open: 'Bot computers here reach the internet directly, and your network and this computer stay blocked. Its owner can turn on the egress proxy to list each connection in Safety.',
  'approval-only': 'This computer has no hard egress boundary. Your approval is the boundary.',
  'sandbox-refused':
    'This bot’s browser runs without its own sandbox. The container is the boundary.',
  'bot-computer':
    'Botroom limits what this computer can reach. Commands you approve can still change files on it.',
  native: (computer: string) =>
    `This runs as your own account on ${computer}. Approving it is the review; it does not isolate your credentials.`,
} as const;

export const VERIFIED_COPY = {
  never: 'Not verified yet.',
  direct: {
    open: 'A command here opened a direct connection, so nothing but your approval stands in the way.',
    blocked: 'A command here could not open a direct connection.',
    unknown: 'The check could not tell whether a command here can open a direct connection.',
  },
} as const;

export function verifiedLine(at: number | null | undefined, now = Date.now()): string {
  if (!at) return VERIFIED_COPY.never;
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return 'Verified just now.';
  if (minutes < 60) return `Verified ${minutes} min ago.`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Verified ${hours} h ago.`;
  return `Verified ${Math.round(hours / 24)} d ago.`;
}

export const ACCESS_COPY = {
  rowLabel: 'Access',
  help: {
    full: 'Bots can run anything you could in a terminal here. Auto-review still stops risky actions for you first.',
    ask: 'Bots can run anything you could in a terminal here, but every command waits for you.',
    off: 'Bots only use the folders and tools you chose for this computer.',
  } satisfies Record<AccessLevel, string>,
  onlyYours:
    'Only computers you add appear here, and only your own requests use them. Each account adds and manages its own.',
  notEnabledLocally: 'Its own setup hasn’t turned this on yet, so nothing runs until it does.',
  boundary: BOUNDARY_COPY['approval-only'],
  confirmTitle: (name: string) => `Give bots full access to ${name}?`,
  confirmBody:
    'Bots will be able to do anything your account can on this computer: read and change your files, use your installed apps and sign-ins, and reach the internet. Auto-review stops actions that delete files, send messages, spend money, change passwords or settings, use sudo or install software, and asks you first. It reduces the risk; it can’t remove it.',
  confirmAction: 'Give full access',
  confirmCancel: 'Keep current access',
} as const;

export const REVIEW_COPY = {
  title: 'Auto-review',
  help: 'Before a bot runs a command on a computer with full access, Botroom checks it. Reading and ordinary work go ahead; risky actions wait for you here in the chat.',
  offHelp:
    'Off: commands on computers with full access run without a check, unless a rule below says to ask.',
  confirmOffTitle: 'Turn off auto-review?',
  confirmOffBody:
    'Commands on computers with full access will run without a check, including ones that delete files, send messages or spend money. Your “Always ask” rules still apply.',
  confirmOffAction: 'Turn off',
  ownerOnly: 'Only the workspace owner can change these.',
  removeEffect: (decision: 'ask' | 'allow', reviewOn: boolean) =>
    decision === 'ask'
      ? reviewOn
        ? 'Commands matching this will run without asking, unless auto-review stops them.'
        : 'Commands matching this will run without asking.'
      : reviewOn
        ? 'Auto-review will check commands matching this again.'
        : 'Auto-review is off, so commands matching this still run without a check.',
  patternKinds: [
    {
      value: 'command',
      label: 'Command starts with',
      placeholder: 'git push',
      help: 'The start of a command line, like “git push” or “curl -X POST”.',
    },
    {
      value: 'program',
      label: 'Program',
      placeholder: 'git',
      help: 'One program name, like git, gh or curl.',
    },
    {
      value: 'hostPath',
      label: 'Folder',
      placeholder: '~/scratch',
      help: 'An absolute or ~/ folder. Allow rules need the command and every path inside it.',
    },
  ] as const,
} as const;

export type PatternKind = (typeof REVIEW_COPY.patternKinds)[number]['value'];

export const CARD_COPY = {
  eyebrow: (bot: string) => `${bot} wants to run a command`,
  title: (computer: string) => `Run this on ${computer}?`,
  says: (bot: string, intent: string) => `${bot} says: ${intent}`,
  where: (cwd: string | null) => `In ${cwd && cwd !== '~' ? cwd : 'your home folder'}`,
  why: 'Why it stopped',
  allow: 'Run once',
  always: (bot: string) => `Always allow this exact command for ${bot}`,
  deny: 'Don’t run',
  cancelTask: 'Cancel task',
  nativeEyebrow: (bot: string) => `${bot}’s coding agent wants to act`,
  nativeTitle: (computer: string) => `Allow this on ${computer}?`,
  fallbackEyebrow: (bot: string) => `${bot} needs your approval`,
  settingEyebrow: (bot: string) => `${bot} wants to change a setting`,
  dontChange: 'Don’t change',
  changeIt: 'Change it',
  ownerOnly: 'Waiting for the account that added this computer to decide.',
  manageAlways: 'Manage in Settings → Safety',
  manageTrust: 'Manage in Settings → Safety',
  showExact: 'Show exact action',
  showLeaves: 'Show what would leave',
} as const;

export type Boundary = 'approval-only' | 'bot-computer' | 'native' | 'none' | 'sandbox-refused';

export function boundaryLine(boundary: Boundary | null, computer: string): string | null {
  if (boundary === 'native') return BOUNDARY_COPY.native(computer);
  if (boundary === 'sandbox-refused' || boundary === 'approval-only' || boundary === 'bot-computer')
    return BOUNDARY_COPY[boundary];
  return null;
}

export const intentTitle = (intent: string | null | undefined) => {
  const line = intent?.replace(/\s+/g, ' ').trim();
  if (!line) return null;
  return line.length > 90 ? `${line.slice(0, 89)}…` : line;
};

type Crossing = {
  sink: 'net.read' | 'net.send';
  scope: { hosts?: string[]; recipients?: string[]; methods?: string[]; maxBytes?: number };
  dataClass: 'private' | 'public';
};
const destinations = (offer: Crossing) =>
  (offer.sink === 'net.send' && offer.scope.recipients?.length
    ? offer.scope.recipients
    : (offer.scope.hosts ?? [])
  ).join(', ');
const emails = (count: number) => `${count} ${count === 1 ? 'email' : 'emails'}`;
const methods = (offer: Crossing) =>
  (offer.scope.methods ?? [offer.sink === 'net.read' ? 'GET' : 'POST']).join('/');

export const TRUST_COPY = {
  noGrants: 'No grants yet. A send to a new place asks first.',
  grantsEmpty: 'No grants yet.',
  eyebrow: (bot: string, offer: Crossing) =>
    offer.sink === 'net.read' ? `${bot} wants to read` : `${bot} wants to send`,
  title: (offer: Crossing) =>
    offer.sink === 'net.read'
      ? `Read from ${destinations(offer)}`
      : offer.scope.recipients?.length
        ? `Send ${emails(offer.scope.recipients.length)}`
        : `Send to ${destinations(offer)}`,
  crossing: (offer: Crossing) =>
    `${offer.sink === 'net.read' ? 'read from' : 'send to'} ${destinations(offer)}`,
  leaves: (offer: Crossing) =>
    offer.sink === 'net.send' && offer.scope.recipients?.length
      ? `${emails(offer.scope.recipients.length)} to ${destinations(offer)}`
      : `A web request to ${destinations(offer)}`,
  preview: (offer: Crossing) =>
    offer.sink === 'net.read'
      ? `A ${methods(offer)} request to ${destinations(offer)}, including everything in its address.`
      : offer.scope.recipients?.length
        ? `An email to ${destinations(offer)}, with what this command puts in it.`
        : `A ${methods(offer)} request to ${destinations(offer)}, with its body.`,
  sink: (offer: Crossing) =>
    offer.sink === 'net.read' ? 'Read' : offer.scope.recipients?.length ? 'Send email' : 'Send',
  dataClass: (value: 'private' | 'public') =>
    value === 'private' ? 'Private data' : 'Public data',
  destination: destinations,
  grantVerb: (row: { sink: string; words?: string | null }) =>
    row.words ? `${sentence(row.words)} at` : row.sink === 'net.read' ? 'Read from' : 'Send to',
  grantName: (row: Crossing & { words?: string | null }) =>
    `${row.words ?? (row.sink === 'net.read' ? 'read from' : 'send to')}${row.words ? ' at' : ''} ${destinations(row)}`,
  runOnce: 'Run once',
  dont: 'Don’t run',
  grantOpen: 'Grant…',
  grant: 'Grant',
  cancel: 'Cancel',
  grantTitle: 'Grant this crossing?',
  scopeThisBot: 'This bot',
  scopeAccount: 'All my bots',
  scopeHelp: 'Every bot you own, or just this one.',
  expiry: { '30d': '30 days', '90d': '90 days', none: 'Until you revoke it' } as const,
  opaque: 'The exact payload is not readable. You can run this command once or deny it.',
  revoked: (crossing: string) => `Revoked · ${crossing}`,
  lastUsed: (at: number | null, now = Date.now()) => {
    if (at === null) return 'Not used yet';
    const ago = age(at, now);
    return ago === 'now' ? 'Last used just now' : `Last used ${ago} ago`;
  },
  ownerOnly: (owner: string) => `Only ${owner} can change this.`,
  blocked: (crossing: string) => `Blocked by your rule: ${crossing}`,
} as const;

const TOOL_WORDS: Record<string, string> = {
  web_search: 'search the web',
  job_search: 'search job listings',
  web_read: 'read a web page',
};
const toolWords = (tool: string) => TOOL_WORDS[tool] ?? 'reach the web';
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const TOOL_COPY = {
  eyebrow: (bot: string, destination: string | null, tool: string, words?: string | null) =>
    words
      ? `${bot} wants to ${words}`
      : destination
        ? `${bot} wants to read`
        : `${bot} wants to ${toolWords(tool)}`,
  title: (tool: string, destination: string | null, words?: string | null) =>
    words ? sentence(words) : destination ? `Read from ${destination}` : sentence(toolWords(tool)),
  crossing: (tool: string, destination: string | null, words?: string | null) =>
    words ?? (destination ? `read from ${destination}` : toolWords(tool)),
  granted: (grant: string, destination: string) =>
    `${grant.charAt(0).toLowerCase()}${grant.slice(1)} at ${destination}`,
  footer: 'Run once allows only this exact call, once. Nothing runs unless you allow it.',
  grantOnlyDeny: 'Don’t allow',
  egressFooter: 'Nothing reached this site. After a grant, the bot runs the step again.',
  writeFooter:
    'Run once makes exactly this change, once. Nothing is sent unless you allow it, and no setting lets it run without asking.',
  writeOutcome: {
    failed: 'Not made: the app refused it, or it stopped before it was sent.',
    needs_review:
      'Botroom sent this but didn’t hear back, so it may or may not have happened. Check the app before asking again.',
  },
} as const;

const CANT_READ = 'Botroom can’t read exactly what this runs: ';
const SHELL_NAMES = /^(sh|bash|zsh|dash|ksh|fish) /;
const CANT_READ_PLAIN: [RegExp, string][] = [
  [/^find -(exec|execdir|ok|okdir) runs a further command$/, 'it runs another program it’s given'],
  [/^\S+ runs another command$/, 'it runs another program it’s given'],
  [/^\S+ is given code to run$/, 'it’s given code to run'],
  [/^git is given configuration that can run code$/, 'it’s given settings that can run code'],
  [/^\S+ runs a command from its program$/, 'its script can run other commands'],
  [
    /^the program name is expanded when it runs$/,
    'which program runs is only decided when it runs',
  ],
  [/^a here-string feeds it text$/, 'it reads its input from text written into the command'],
];
export const unreadableFlag = (flag: string) => flag.startsWith(CANT_READ);
export function plainFlag(flag: string): string {
  if (!flag.startsWith(CANT_READ)) return flag;
  const detail = flag.slice(CANT_READ.length);
  if (SHELL_NAMES.test(detail) && / is given code to run$/.test(detail))
    return `${CANT_READ}it passes code to a shell`;
  const hit = CANT_READ_PLAIN.find(([pattern]) => pattern.test(detail));
  return `${CANT_READ}${hit ? hit[1] : 'it does something Botroom can’t predict'}`;
}

export function plainReason(reason: string): string {
  if (/^sends or changes data on a network service\b/i.test(reason))
    return 'It sends data to a network service.';
  return reason;
}

export const AUDIT_COPY = {
  decision: {
    allowed: 'Ran without asking',
    asked: 'Asked you',
    approved: 'You allowed',
    denied: 'Denied',
    expired: 'Timed out, not run',
    cancelled: 'Stopped',
    completed: 'Finished',
    failed: 'Finished with an error',
    needs_review: 'Needs a look',
    full: 'Access set to Full access',
    ask: 'Access set to Ask every time',
    off: 'Access turned off',
    sandbox_refused: 'Bot computer’s browser started without its own sandbox',
    image_recreated: 'Bot computer started again from the host’s current image',
  } as Record<string, string>,
} as const;

export const auditWords = (decision: string) =>
  Object.hasOwn(AUDIT_COPY.decision, decision)
    ? AUDIT_COPY.decision[decision]!
    : decision.replaceAll('_', ' ');

const TOOL_DESCRIPTIONS = new Map([
  ['gog', 'Reads your Google Drive, Calendar and Sheets; changes a Sheet only when you approve'],
  ['gws', 'Reads your Google Drive and Calendar, read-only'],
  ['ms-todo', 'Reads your Microsoft To Do'],
  [
    'browser_tabs',
    'Reads the addresses and titles of your open browser tabs, only for sites you name',
  ],
]);

export const TOOLS_COPY = {
  rowLabel: 'Tools on this computer',
  help: 'Bots can use the ones you switch on here, whatever Access is set to. Settings → Tools lists every tool.',
  describe: (tool: string, found: boolean) =>
    !found ? 'Not found on this computer right now' : (TOOL_DESCRIPTIONS.get(tool) ?? null),
  changed: (tool: string, on: boolean, computer: string) =>
    `${tool} ${on ? 'on' : 'off'} for bots on ${computer}`,
} as const;
