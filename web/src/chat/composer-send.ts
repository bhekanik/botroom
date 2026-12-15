export type FailedSend = { content: string; words: boolean; chatId: string | null } | null;
export type CarriedFailure = { problem: string; failed: FailedSend };

export type SendIntent = {
  content: string;
  words: boolean;
  chatId: string | null;
  scopeChatId: string | null;
  fresh: boolean;
};
export type SendOperation = { phase: 'idle' } | { phase: 'sending'; intent: SendIntent };
export const idleSend: SendOperation = { phase: 'idle' };

export type SendOperationEvent =
  | { type: 'begin'; intent: Omit<SendIntent, 'scopeChatId'> }
  | { type: 'scoped'; chatId: string }
  | { type: 'settled' };
export type SendOperationOutcome =
  | { disposition: 'applied'; operation: SendOperation }
  | { disposition: 'refused'; reason: 'busy' | 'empty'; operation: SendOperation }
  | { disposition: 'ignored'; reason: 'not_sending'; operation: SendOperation };

export function reduceSendOperation(
  operation: SendOperation,
  event: SendOperationEvent,
): SendOperationOutcome {
  if (event.type === 'begin') {
    if (operation.phase === 'sending') return { disposition: 'refused', reason: 'busy', operation };
    if (!event.intent.content.trim()) return { disposition: 'refused', reason: 'empty', operation };
    return {
      disposition: 'applied',
      operation: { phase: 'sending', intent: { ...event.intent, scopeChatId: null } },
    };
  }
  if (operation.phase !== 'sending')
    return { disposition: 'ignored', reason: 'not_sending', operation };
  if (event.type === 'scoped')
    return {
      disposition: 'applied',
      operation: { phase: 'sending', intent: { ...operation.intent, scopeChatId: event.chatId } },
    };
  return { disposition: 'applied', operation: idleSend };
}

const AFTER_SENT = '\n';

export const typedSince = (sent: string, draft: string): string | null => {
  if (draft === sent) return '';
  return draft.startsWith(sent + AFTER_SENT) ? draft.slice(sent.length + AFTER_SENT.length) : null;
};

export const draftWhileSending = (sent: string, typed: string): string =>
  typed ? sent + AFTER_SENT + typed : sent;

export function draftAfterSend(a: {
  words: boolean;
  draft: string;
  content: string;
  sameQuote: boolean;
  edited: boolean;
}): string | null {
  if (a.words || !a.sameQuote || a.edited) return null;
  return typedSince(a.content, a.draft);
}

export type SendFailurePlan = {
  restoreDraft: boolean;
  retry: FailedSend;
  deliver: { to: 'here' } | { to: 'carried'; chatId: string } | { to: 'nowhere' };
};
export function planSendFailure(
  intent: SendIntent,
  failure: { retry: boolean },
  ctx: { mounted: boolean; boxEmpty: boolean },
): SendFailurePlan {
  const scoped = intent.scopeChatId;
  return {
    restoreDraft: intent.fresh && !intent.words && scoped !== null && ctx.boxEmpty,
    retry: failure.retry
      ? { content: intent.content, words: intent.words, chatId: scoped ?? intent.chatId }
      : null,
    deliver: ctx.mounted
      ? { to: 'here' }
      : scoped !== null
        ? { to: 'carried', chatId: scoped }
        : { to: 'nowhere' },
  };
}

export const retryableSend = (
  failed: FailedSend,
  chatId: string | null,
  text: string,
): FailedSend =>
  failed && failed.chatId === chatId && (failed.words || failed.content === text) ? failed : null;
