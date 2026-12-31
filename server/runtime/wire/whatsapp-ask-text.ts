export type PendingAskKind =
  | 'policy'
  | 'approval'
  | 'schedule'
  | 'schedule-change'
  | 'intent'
  | 'credential'
  | 'setting'
  | 'reconnect'
  | 'chatgpt';

export type PendingWhatsAppAsk = {
  key: string;
  kind: PendingAskKind;
  id: string;
  chatId: string;
  botId: string;
  botName: string;
  body: string;
  options: string[];
  decidable: boolean;
  createdAt: number;
};

export const APPROVE_RE =
  /^(?:approve|approved|allow|yes|yes please|yep|yeah|y|ok|okay|confirm|go ahead|do it)[.!]?$/i;
export const DENY_RE =
  /^(?:deny|denied|reject|rejected|no|no thanks|nope|n|cancel|decline|don['’]?t)[.!]?$/i;
export const DIRECT_RE = /^(?:approve|approved|allow|deny|denied|reject|rejected)[.!]?$/i;
export const CANCEL_RE = /^(?:cancel|skip|nevermind|never mind)\.?$/i;
export const APPROVE_REACTION = /^(?:👍|✅|👌|🆗)/u;
export const DENY_REACTION = /^(?:👎|❌|🚫|✋|⛔)/u;
const MAX_POLL_OPTIONS = 12;
const MAX_POLL_OPTION_CHARS = 100;
const MAX_POLL_QUESTION_CHARS = 255;

export function isPollable(ask: PendingWhatsAppAsk): boolean {
  return (
    ask.kind === 'intent' &&
    ask.options.length >= 2 &&
    ask.options.length <= MAX_POLL_OPTIONS &&
    ask.body.length <= MAX_POLL_QUESTION_CHARS &&
    ask.options.every((option) => option.length <= MAX_POLL_OPTION_CHARS) &&
    new Set(ask.options).size === ask.options.length
  );
}

export function parseAttentionTarget(target: string): { kind: PendingAskKind; id: string } | null {
  const prefixes: Array<[string, PendingAskKind]> = [
    ['policy-', 'policy'],
    ['approval-', 'approval'],
    ['schedule-change-', 'schedule-change'],
    ['schedule-', 'schedule'],
    ['intent-', 'intent'],
    ['credential-', 'credential'],
    ['setting-', 'setting'],
    ['reconnect-', 'reconnect'],
    ['chatgpt-', 'chatgpt'],
  ];
  for (const [prefix, kind] of prefixes) {
    if (target.startsWith(prefix)) {
      const id = target.slice(prefix.length);
      if (id) return { kind, id };
    }
  }
  return null;
}

export function formatPrivateAsk(ask: PendingWhatsAppAsk, chatUrl: string | null): string {
  const where = chatUrl ? `Open it in Botroom: ${chatUrl}` : 'Open Botroom to answer it.';
  return `*${ask.botName} needs a decision:* it involves secret information, so it is not shown here. ${where}`;
}

export function formatPendingAsk(ask: PendingWhatsAppAsk, chatUrl: string | null): string {
  if (ask.kind === 'policy') {
    return [
      `*Approval needed:* ${ask.body}`,
      'React 👍 to approve or 👎 to deny, or reply *approve* or *deny*.',
    ].join('\n');
  }
  if (ask.kind === 'approval') {
    return [
      `*Computer approval needed:* ${ask.body}`,
      'React 👍 to approve or 👎 to deny, or reply *approve* or *deny*.',
    ].join('\n');
  }
  if (ask.kind === 'schedule' || ask.kind === 'schedule-change') {
    return [
      `*Schedule confirmation:* ${ask.body}`,
      'React 👍 to approve or 👎 to deny, or reply *approve* or *deny*.',
    ].join('\n');
  }
  if (ask.kind === 'intent') {
    const lines = [`*Question:* ${ask.body}`];
    if (ask.options.length) {
      lines.push('');
      ask.options.forEach((opt, index) => lines.push(`${index + 1}. ${opt}`));
      lines.push('');
      lines.push('Reply with a number, your answer, or *cancel*.');
    } else {
      lines.push('Swipe-reply with your answer, or reply *cancel*.');
    }
    return lines.join('\n');
  }
  return chatUrl
    ? `*Action needed in Botroom:* ${ask.body}\nOpen ${ask.botName} in Botroom to complete this securely: ${chatUrl}`
    : `*Action needed in Botroom:* ${ask.body}\nOpen Botroom to complete this securely.`;
}
