export type OutboundPhoneProviderName = 'agentphone' | 'vapi' | 'twilio';

export type ProviderCapabilities = {
  liveListen: boolean;
  liveTakeover: boolean;
  liveSteer: boolean;
  ukCallerId: boolean;
};

export const DEFAULT_DISCLOSURE_PREFIX = 'Hi, I am an AI assistant calling on behalf of my owner.';

const E164 = /^\+[1-9]\d{7,14}$/;

const BLOCKED_SHORT_CODES = new Set([
  '999',
  '112',
  '911',
  '111',
  '101',
  '105',
  '119',
  '155',
  '988',
  '000',
  '08',
  '110',
  '118',
  '119',
  '123',
  '1471',
  '211',
  '311',
  '411',
  '511',
  '611',
  '711',
  '811',
]);

const BLOCKED_PREFIXES: { pattern: RegExp; reason: string }[] = [
  {
    pattern: /^\+44(?:999|112|111|101|105|119|116\d*|123|1471)$/,
    reason: 'Emergency and short-code numbers cannot be called by a bot.',
  },
  {
    pattern: /^\+1(?:911|988|211|311|411|511|611|711|811)$/,
    reason: 'Emergency and N11 short-code numbers cannot be called by a bot.',
  },
  {
    pattern: /^\+44(?:9\d|87\d|84\d|70\d)/,
    reason: 'UK premium-rate and service numbers (+44 9xx / 87x / 84x / 70x) are blocked.',
  },
  {
    pattern: /^\+1(?:900|976)/,
    reason: 'Premium-rate numbers (+1 900 / 976) are blocked.',
  },
];

export function capabilitiesForProvider(provider: OutboundPhoneProviderName): ProviderCapabilities {
  if (provider === 'vapi') {
    return { liveListen: true, liveTakeover: true, liveSteer: true, ukCallerId: true };
  }
  if (provider === 'twilio') {
    return { liveListen: true, liveTakeover: true, liveSteer: true, ukCallerId: true };
  }
  return { liveListen: false, liveTakeover: false, liveSteer: false, ukCallerId: false };
}

export function normalizeE164(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s().-]+/g, '');
  if (!cleaned) return null;
  if (BLOCKED_SHORT_CODES.has(cleaned.replace(/^\+/, ''))) return null;
  if (!E164.test(cleaned)) return null;
  return cleaned;
}

export function refusalForOutboundNumber(raw: string): string | null {
  const stripped = raw.trim().replace(/[\s().-]+/g, '');
  if (!stripped)
    return 'Provide a destination phone number in E.164 format (for example +14155551234 or +442079460958).';
  if (BLOCKED_SHORT_CODES.has(stripped.replace(/^\+/, ''))) {
    return 'Emergency and short-code numbers cannot be called by a bot. Dial it directly yourself.';
  }
  if (!E164.test(stripped)) {
    return 'Use a valid international E.164 phone number starting with + and country code (for example +14155551234 or +442079460958).';
  }
  for (const rule of BLOCKED_PREFIXES) {
    if (rule.pattern.test(stripped)) return rule.reason;
  }
  return null;
}

export function buildOutboundSystemPrompt(input: {
  calleeName: string;
  goal: string;
  allowedDetails?: string | null;
  canCommit: boolean;
  disclosurePrefix: string;
  transferNumber?: string | null;
  ownerName?: string | null;
}): string {
  const owner = input.ownerName?.trim() || 'your owner';
  const disclosure = input.disclosurePrefix.trim() || DEFAULT_DISCLOSURE_PREFIX;
  const lines = [
    `You are placing a real phone call to ${input.calleeName || 'the recipient'} on behalf of ${owner}.`,
    `Be polite, clear, natural, and concise. Early in the call, disclose clearly: "${disclosure}"`,
    `Goal for this call: ${input.goal.trim()}`,
    input.canCommit
      ? 'You ARE authorized to confirm or book within the goal stated above. Read back the exact confirmed time, price, reference number, and name before hanging up.'
      : 'You are ONLY inquiring and gathering information. Do NOT commit to a booking, payment, contract, or binding agreement; instead ask for options and say you will confirm with your owner.',
    'Never invent personal facts, payment details, passwords, or dates of birth that were not explicitly provided below.',
  ];
  if (input.allowedDetails?.trim()) {
    lines.push(`Details you may share if asked:\n${input.allowedDetails.trim()}`);
  }
  if (input.transferNumber?.trim()) {
    lines.push(
      `If the recipient insists on speaking directly with ${owner} for verification or a decision outside your scope, offer to transfer the call to ${owner} or take a callback number.`,
    );
  }
  lines.push(
    'If you reach voicemail, leave a concise 1–2 sentence message with the reason for calling and end the call politely.',
  );
  return lines.join('\n\n');
}
