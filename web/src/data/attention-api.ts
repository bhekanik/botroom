import { getV1, postV1 } from '@/data/api';
import {
  parseAttentionSaved,
  parseReadThroughReceipt,
  parsePushKeyRead,
  parsePushSubscribed,
  parsePushTested,
} from '../../../contracts/generated/client.generated.mjs';
import type {
  AttentionPresentInput,
  AttentionReadThroughInput,
  AttentionReceiptInput,
  AttentionSeenInput,
  PushSubscribe,
} from '../../../contracts/generated/api-types.generated.ts';

export const leaveReceipt = async (input: AttentionReceiptInput) =>
  parseAttentionSaved(await postV1('/api/v1/attention/receipts', input));

export const readThrough = async (input: AttentionReadThroughInput) =>
  parseReadThroughReceipt(await postV1('/api/v1/attention/read-through', input));

export const markSeen = async (input: AttentionSeenInput) =>
  parseAttentionSaved(await postV1('/api/v1/attention/seen', input));

export const reportPresence = async (input: AttentionPresentInput) =>
  parseAttentionSaved(await postV1('/api/v1/attention/present', input));

export const readPushKey = async () => parsePushKeyRead(await getV1('/api/v1/push'));
export const subscribePush = async (input: PushSubscribe) =>
  parsePushSubscribed(await postV1('/api/v1/push/subscriptions', input));
export const unsubscribePush = async (endpoint: string) =>
  parsePushSubscribed(await postV1('/api/v1/push/subscriptions/remove', { endpoint }));
export const testPush = async (endpoint: string) =>
  parsePushTested(await postV1('/api/v1/push/test', { endpoint }));
