import { composerKey, drafts } from '@/data';
import type { Sending } from '@/workspace-context';
import {
  draftWhileSending,
  idleSend,
  reduceSendOperation,
  typedSince,
  type CarriedFailure,
  type SendOperation,
  type SendOperationEvent,
} from './composer-send';

export let sendOperation: SendOperation = idleSend;

export function advanceSend(event: SendOperationEvent) {
  const outcome = reduceSendOperation(sendOperation, event);
  if (outcome.disposition === 'applied') sendOperation = outcome.operation;
  return outcome;
}

const appended = (before: string, said: string) =>
  before && !/\s$/.test(before) ? `${before} ${said}` : before + said;

export function dictatedInto(target: string, said: string): { draft: string; held: boolean } {
  const current = drafts.get(target);
  const intent = sendOperation.phase === 'sending' ? sendOperation.intent : null;
  const sent =
    intent?.scopeChatId && !intent.words && composerKey(intent.scopeChatId) === target
      ? intent.content
      : null;
  const since = sent === null ? null : typedSince(sent, current);
  return sent !== null && since !== null
    ? { draft: draftWhileSending(sent, appended(since, said)), held: true }
    : { draft: appended(current, said), held: false };
}

export const carried = new Map<string, CarriedFailure>();

const carriedListeners = new Set<() => void>();

export function carry(key: string, failure: CarriedFailure) {
  carried.set(key, failure);
  for (const listener of carriedListeners) listener();
}

export const subscribeCarried = (listener: () => void) => {
  carriedListeners.add(listener);
  return () => {
    carriedListeners.delete(listener);
  };
};

export type AcceptedSend = Pick<Sending, 'started' | 'replyTo' | 'files'> & { text: string };
const accepted = new Map<string, readonly AcceptedSend[]>();
const acceptedListeners = new Set<() => void>();
const NONE: readonly AcceptedSend[] = [];

export const acceptedSends = (chatId: string | null) =>
  (chatId ? accepted.get(chatId) : undefined) ?? NONE;

function setAccepted(chatId: string, sends: readonly AcceptedSend[]) {
  if (sends.length) accepted.set(chatId, sends);
  else accepted.delete(chatId);
  for (const listener of acceptedListeners) listener();
}

export const acceptSend = (chatId: string, send: AcceptedSend) =>
  setAccepted(chatId, [...acceptedSends(chatId), send]);

export const dropAccepted = (chatId: string, started?: ReadonlySet<number>) => {
  const current = acceptedSends(chatId);
  const remaining = started ? current.filter((send) => !started.has(send.started)) : NONE;
  if (remaining.length !== current.length) setAccepted(chatId, remaining);
};

export const subscribeAccepted = (listener: () => void) => {
  acceptedListeners.add(listener);
  return () => {
    acceptedListeners.delete(listener);
  };
};
