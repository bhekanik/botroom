export const RETRY_CLASSES = ['transient', 'auth', 'quota', 'config', 'unknown'] as const;
export type RetryClass = (typeof RETRY_CLASSES)[number];
export type ReasonFamily = 'model' | 'job' | 'delivery';
export type Ladder = 'fast' | 'slow';
export type StepButton = { label: string; to: 'models' | 'usage' };
export type BillingLink = { label: string; href: string };
export type ReasonStep = {
  text: string;
  buttons: readonly StepButton[];
  link: BillingLink | null;
};

type Reason = {
  families: readonly ReasonFamily[];
  retryClass: RetryClass;
  ladder?: Ladder;
  sentence: string;
  step?: {
    text: string;
    textWithoutBilling?: string;
    billing?: true;
    buttons?: readonly StepButton[];
  };
};

const BACKUP: StepButton = { label: 'Set a backup model', to: 'models' };
const RAISE: StepButton = { label: 'Raise the limit', to: 'usage' };
const SIGN_IN: StepButton = { label: 'Sign in again', to: 'models' };
const MODEL: readonly ReasonFamily[] = ['model'];
const JOB: readonly ReasonFamily[] = ['job'];

const table = {
  cancelled: {
    families: ['model', 'job', 'delivery'],
    retryClass: 'config',
    sentence: 'Stopped',
  },
  restart: {
    families: MODEL,
    retryClass: 'unknown',
    sentence:
      'Botroom restarted while this was running and could not tell whether the model had started answering, so it did not send it again',
    step: { text: 'Retry it if you still want an answer.' },
  },
  refusal: {
    families: MODEL,
    retryClass: 'config',
    sentence: '{provider} declined this request',
    step: { text: 'Change the request, or pick another model.' },
  },
  authentication: {
    families: MODEL,
    retryClass: 'auth',
    sentence: '{provider} sign-in expired or is invalid',
    step: { text: 'Sign in again, or pick another model to keep going.', buttons: [SIGN_IN] },
  },
  credits: {
    families: MODEL,
    retryClass: 'quota',
    sentence: '{provider} credits ran out',
    step: {
      text: 'Add credits, or pick another model now.',
      textWithoutBilling: 'Pick another model now, or add a backup so this switches by itself.',
      billing: true,
      buttons: [BACKUP],
    },
  },
  quota: {
    families: MODEL,
    retryClass: 'quota',
    sentence: '{provider} usage limit reached',
    step: {
      text: 'The limit resets on its own. Pick another model to keep going now.',
      billing: true,
      buttons: [BACKUP],
    },
  },
  cap: {
    families: MODEL,
    retryClass: 'quota',
    sentence: 'Your monthly OpenRouter limit is used up',
    step: {
      text: 'Raise it in Usage & limits, or pick a subscription model.',
      buttons: [RAISE, BACKUP],
    },
  },
  overall_cap: {
    families: MODEL,
    retryClass: 'quota',
    sentence: 'Your overall monthly limit is used up',
    step: {
      text: 'Raise it in Usage & limits, or pick a subscription model.',
      buttons: [RAISE, BACKUP],
    },
  },
  not_entitled: {
    families: MODEL,
    retryClass: 'transient',
    ladder: 'slow',
    sentence: 'This model isn’t included in your {provider} plan',
    step: { text: 'Pick another, or check your plan.', buttons: [BACKUP] },
  },
  unavailable: {
    families: MODEL,
    retryClass: 'transient',
    ladder: 'slow',
    sentence: 'This model isn’t available',
    step: { text: 'Pick another model to keep going.', buttons: [BACKUP] },
  },
  rate_limit: {
    families: MODEL,
    retryClass: 'transient',
    ladder: 'fast',
    sentence: 'Rate limited by {provider}',
    step: { text: 'Try again in a moment, or pick another model.' },
  },
  outage: {
    families: MODEL,
    retryClass: 'transient',
    ladder: 'fast',
    sentence: '{provider} isn’t answering right now',
    step: { text: 'Try again in a moment, or pick another model.' },
  },
  invalid_request: {
    families: MODEL,
    retryClass: 'config',
    sentence: 'The model rejected the request',
    step: { text: 'Pick another model, or change what you asked.' },
  },
  context: {
    families: MODEL,
    retryClass: 'config',
    sentence: 'The conversation is too long for this model',
    step: { text: 'Pick a model that reads more, or start a new chat.' },
  },
  compaction_degraded: {
    families: MODEL,
    retryClass: 'config',
    sentence: 'A summary of earlier messages lost some detail',
  },
  unknown: {
    families: MODEL,
    retryClass: 'unknown',
    sentence: 'The model returned an error',
    step: { text: 'Retry, or pick another model.' },
  },
  not_eligible_computer: {
    families: JOB,
    retryClass: 'config',
    sentence: 'No computer you’ve paired can do this',
    step: { text: 'Pair a computer that can, or allow it on one you have.' },
  },
  approval_denied: {
    families: JOB,
    retryClass: 'config',
    sentence: 'This wasn’t allowed to run',
    step: { text: 'Ask again if you want it done.' },
  },
  approval_expired: {
    families: JOB,
    retryClass: 'config',
    sentence: 'The request timed out before anyone answered',
    step: { text: 'Ask again and answer the card.' },
  },
  blocked_destination: {
    families: JOB,
    retryClass: 'config',
    sentence: 'A site you blocked was in the way',
    step: { text: 'Allow the site, or ask for another way.' },
  },
  needs_human_login: {
    families: JOB,
    retryClass: 'auth',
    sentence: 'Needs you at the keyboard',
    step: { text: 'Take over the computer, sign in yourself, then hand it back.' },
  },
  secret_unavailable: {
    families: JOB,
    retryClass: 'auth',
    sentence: 'A saved secret it needed couldn’t be used',
    step: { text: 'Check the secret, then ask again.' },
  },
  prerequisite_not_completed: {
    families: JOB,
    retryClass: 'config',
    sentence: 'A step it depended on didn’t finish',
    step: { text: 'Fix that step first, then try again.' },
  },
  worker_offline: {
    families: JOB,
    retryClass: 'transient',
    sentence: 'The computer was offline',
    step: { text: 'Turn it on and connect it, then try again.' },
  },
  worker_revoked: {
    families: JOB,
    retryClass: 'config',
    sentence: 'The computer was removed while this ran',
    step: { text: 'Pair it again, then try again.' },
  },
  deadline: {
    families: JOB,
    retryClass: 'transient',
    sentence: 'It took longer than allowed',
    step: { text: 'Try again, or ask for a smaller piece.' },
  },
  dispatch_unconfirmed: {
    families: JOB,
    retryClass: 'unknown',
    sentence: 'Botroom couldn’t confirm whether it ran',
    step: { text: 'Check the computer before asking again.' },
  },
  failed: {
    families: JOB,
    retryClass: 'unknown',
    sentence: 'The computer reported a failure',
    step: { text: 'Check the details, then try again.' },
  },
  outcome_unknown: {
    families: ['delivery'],
    retryClass: 'unknown',
    sentence: 'Botroom couldn’t confirm the result arrived',
    step: { text: 'Check the conversation before asking again.' },
  },
} as const satisfies Record<string, Reason>;

export type ReasonCode = keyof typeof table;
export const REASONS: Readonly<Record<ReasonCode, Reason>> = Object.freeze(table);
export const REASON_CODES = Object.freeze(Object.keys(table) as ReasonCode[]);

const BILLING: Readonly<Record<string, BillingLink>> = Object.freeze({
  openrouter: { label: 'Add OpenRouter credits', href: 'https://openrouter.ai/settings/credits' },
  openai: {
    label: 'Open OpenAI billing',
    href: 'https://platform.openai.com/settings/organization/billing/overview',
  },
});

export const isReasonCode = (value: unknown): value is ReasonCode =>
  typeof value === 'string' && Object.hasOwn(REASONS, value);

export const reasonCodesOf = (family: ReasonFamily): readonly ReasonCode[] =>
  REASON_CODES.filter((code) => REASONS[code].families.includes(family));

export const retryClassOf = (code: unknown): RetryClass =>
  isReasonCode(code) ? REASONS[code].retryClass : 'unknown';

export const ladderOf = (code: unknown): Ladder | null =>
  isReasonCode(code) ? (REASONS[code].ladder ?? null) : null;

export const plainReason = (code: unknown, provider = 'The provider'): string =>
  REASONS[isReasonCode(code) ? code : 'unknown'].sentence.replace('{provider}', provider);

export const billingLink = (provider: unknown) =>
  typeof provider === 'string' && Object.hasOwn(BILLING, provider) ? BILLING[provider]! : null;

export function reasonStep(code: unknown, provider?: unknown): ReasonStep | null {
  const step = isReasonCode(code) ? REASONS[code].step : undefined;
  if (!step) return null;
  const link = step.billing ? billingLink(provider) : null;
  return {
    text: step.textWithoutBilling !== undefined && !link ? step.textWithoutBilling : step.text,
    buttons: step.buttons ?? [],
    link,
  };
}
