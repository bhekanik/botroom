import { WhatsAppError } from '../../connectors/index.ts';
import { classifyModelFailure } from '../../models/index.ts';

const MODELS = 'Check Settings → Models in Botroom';
const CREDIT = 'Add credit or raise the limit in Botroom Settings, then send it again.';

const FAILURES: Readonly<Record<string, (botName: string) => string>> = {
  authentication: (bot) =>
    `${bot} is signed out of its model. Sign in again in Settings → Models in Botroom, then send this again.`,
  credits: (bot) => `${bot} stopped because the model account is out of credit. ${CREDIT}`,
  quota: (bot) => `${bot} stopped because the usage limit is reached. ${CREDIT}`,
  cap: (bot) => `${bot} stopped because your monthly limit is reached. ${CREDIT}`,
  overall_cap: (bot) => `${bot} stopped because your overall monthly limit is reached. ${CREDIT}`,
  not_entitled: (bot) =>
    `${bot} uses a model that your subscription does not include. Pick another one in Settings → Models in Botroom.`,
  unavailable: (bot) => `${bot} could not reach its model right now. ${MODELS}.`,
  rate_limit: (bot) => `${bot}’s model is busy. Wait a minute, then send this again.`,
  outage: (bot) =>
    `${bot}’s model service has a problem right now. Try again in a few minutes. ${MODELS} if it continues.`,
  refusal: (bot) => `${bot}’s model refused this request. Try saying it another way.`,
  context: (bot) =>
    `This conversation is too long for ${bot}’s model. Start a new conversation with ${bot} in Botroom.`,
  invalid_request: (bot) =>
    `${bot}’s model could not read this request. Send it again, or pick another model in Settings → Models in Botroom.`,
  restart: (bot) =>
    `Botroom restarted while ${bot} was working on this. Send it again if you still need it.`,
};

const PLAIN_SENTENCE = /^[A-Z][^{}<>\[\]_=]{12,220}$/;

export const plainReason = (detail: string): string | null =>
  PLAIN_SENTENCE.test(detail.trim()) ? detail.trim().replace(/[.!]*$/, '.') : null;

export function isRetryableSend(error: unknown): boolean {
  return error instanceof WhatsAppError && [429, 503].includes(error.status);
}

export function isOffline(error: unknown): boolean {
  return isRetryableSend(error) && (error as WhatsAppError).code !== 'send_failed';
}

export function isStopped(error: unknown): boolean {
  return /cancelled by stop/i.test(error instanceof Error ? error.message : String(error));
}

export function whatsAppFailure(botName: string, kind: string | null): string {
  return (
    FAILURES[kind ?? '']?.(botName) ??
    `${botName} couldn’t finish this. Send it again, or open the chat in Botroom to see what happened.`
  );
}

export function friendlyWhatsAppError(botName: string, error: unknown): string {
  if (error instanceof WhatsAppError)
    return 'WhatsApp did not accept my answer to this. Send it again if you still need it.';
  const message = (error instanceof Error ? error.message : String(error)).trim();
  if (/secret/i.test(message) && /message|vault/i.test(message)) {
    return 'That message looks like it contains a saved secret, so Botroom blocked it for safety. Send it in Botroom instead.';
  }
  if (/budget|cap reached|spending limit/i.test(message)) {
    return `${botName} paused because your usage budget was reached. Adjust limits in Botroom Settings.`;
  }
  if (/interrupted|restart/i.test(message)) return whatsAppFailure(botName, 'restart');
  const { kind } = classifyModelFailure({ stopReason: 'error', errorMessage: message });
  if (Object.hasOwn(FAILURES, kind)) return whatsAppFailure(botName, kind);
  if (/model|provider|api key|not configured|unavailable/i.test(message))
    return whatsAppFailure(botName, 'unavailable');
  const reason = plainReason(message);
  return reason
    ? `${botName} couldn’t finish this: ${reason} Send it again, or open the chat in Botroom.`
    : whatsAppFailure(botName, null);
}
