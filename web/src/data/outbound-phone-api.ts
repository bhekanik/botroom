import { getV1, postV1 } from '@/data/api';
import type {
  AgentPhoneSignUpReceipt,
  OutboundCallControlled,
  OutboundCallList,
  OutboundCallRecord,
  OutboundPhoneNumber,
  OutboundPhoneNumberList,
  OutboundPhoneSettings,
} from '../../../contracts/generated/api-types.generated.ts';

export type OutboundPhoneProviderId = 'agentphone' | 'vapi' | 'twilio';
export type { OutboundCallRecord, OutboundPhoneNumber, OutboundPhoneSettings };

export const readPhoneSettings = async (): Promise<OutboundPhoneSettings> =>
  (await getV1('/api/v1/phone/settings')) as OutboundPhoneSettings;

export const updatePhoneSettings = async (input: {
  provider?: OutboundPhoneProviderId;
  transferNumber?: string | null;
  disclosurePrefix?: string;
  phoneNumber?: string | null;
  phoneNumberId?: string | null;
  agentId?: string | null;
  voiceId?: string | null;
}): Promise<OutboundPhoneSettings> =>
  (await postV1('/api/v1/phone/settings', input)) as OutboundPhoneSettings;

export const listPhoneNumbers = async (): Promise<OutboundPhoneNumberList> =>
  (await getV1('/api/v1/phone/numbers')) as OutboundPhoneNumberList;

export const setPhoneApiKey = async (input: {
  provider?: OutboundPhoneProviderId;
  apiKey: string;
}): Promise<OutboundPhoneSettings> =>
  (await postV1('/api/v1/phone/key', input)) as OutboundPhoneSettings;

export const removePhoneApiKey = async (
  provider?: OutboundPhoneProviderId,
): Promise<OutboundPhoneSettings> =>
  (await postV1('/api/v1/phone/key/delete', provider ? { provider } : {})) as OutboundPhoneSettings;

export const startAgentPhoneSignUp = async (input: {
  email: string;
  agentName?: string;
}): Promise<AgentPhoneSignUpReceipt> =>
  (await postV1('/api/v1/phone/agentphone/signup', input)) as AgentPhoneSignUpReceipt;

export const verifyAgentPhoneSignUp = async (input: {
  verificationId: string;
  otpCode: string;
}): Promise<OutboundPhoneSettings> =>
  (await postV1('/api/v1/phone/agentphone/verify', input)) as OutboundPhoneSettings;

export const listOutboundCalls = async (botId?: string): Promise<OutboundCallList> => {
  const query = botId ? `?botId=${encodeURIComponent(botId)}` : '';
  return (await getV1(`/api/v1/phone/calls${query}`)) as OutboundCallList;
};

export const refreshOutboundCall = async (callId: string): Promise<OutboundCallRecord> =>
  (await postV1(
    `/api/v1/phone/calls/${encodeURIComponent(callId)}/refresh`,
    {},
  )) as OutboundCallRecord;

export const controlOutboundCall = async (
  callId: string,
  input: { action: 'hangup' | 'transfer' | 'steer'; message?: string; transferNumber?: string },
): Promise<OutboundCallControlled> =>
  (await postV1(
    `/api/v1/phone/calls/${encodeURIComponent(callId)}/control`,
    input,
  )) as OutboundCallControlled;
