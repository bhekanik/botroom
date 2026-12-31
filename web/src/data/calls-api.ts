import { getV1, newRequestId, postV1 } from '@/data/api';
import type {
  AccountCallsUpdated,
  BotCallsList,
  BotCallsUpdated,
  BotVoiceUpdated,
  CallActiveRead,
  CallRead,
  CallRecord,
  CallStarted,
  CallUpdated,
} from '../../../contracts/generated/api-types.generated.ts';

export type CallTranscriptTurn = NonNullable<CallRead['transcript']>[number];
export type { CallRead, CallRecord };

export const readActiveCall = async (): Promise<CallActiveRead> =>
  (await getV1('/api/v1/calls/active')) as CallActiveRead;

export const readBotCall = async (callId: string): Promise<CallRead> =>
  (await getV1(`/api/v1/calls/${encodeURIComponent(callId)}`)) as CallRead;

export const startBotCall = async (botId: string, chatId?: string): Promise<CallStarted> =>
  (await postV1('/api/v1/calls/start', {
    botId,
    ...(chatId ? { chatId } : {}),
  })) as CallStarted;

export const endBotCall = async (
  callId: string,
  reason: 'completed' | 'failed' = 'completed',
): Promise<CallUpdated> =>
  (await postV1(`/api/v1/calls/${encodeURIComponent(callId)}/end`, { reason })) as CallUpdated;

export const updateAccountCalls = async (on: boolean): Promise<AccountCallsUpdated> =>
  (await postV1('/api/v1/account/calls', {
    operationId: newRequestId(),
    on,
  })) as AccountCallsUpdated;

export const updateBotCalls = async (
  botId: string,
  onNeedsYou: boolean,
): Promise<BotCallsUpdated> =>
  (await postV1(`/api/v1/bots/${encodeURIComponent(botId)}/calls`, {
    operationId: newRequestId(),
    onNeedsYou,
  })) as BotCallsUpdated;

export const listBotCalls = async (botId: string): Promise<BotCallsList> =>
  (await getV1(`/api/v1/bots/${encodeURIComponent(botId)}/calls`)) as BotCallsList;

export const updateBotVoice = async (
  botId: string,
  voice: string | null,
): Promise<BotVoiceUpdated> =>
  (await postV1(`/api/v1/bots/${encodeURIComponent(botId)}/voice`, {
    operationId: newRequestId(),
    voice,
  })) as BotVoiceUpdated;
