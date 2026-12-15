import type { OutboundPhoneSettingsValue } from '../../contracts/index.ts';
import type { ProviderKeys } from '../vault/index.ts';
import type { agentPhoneClient } from './outbound-phone-agentphone.ts';
import type { OutboundPhoneStore } from './outbound-phone-store.ts';
import type { vapiClient } from './outbound-phone-vapi.ts';
import type { UnifiedOutboundSnapshot } from './outbound-phone-webhooks.ts';

export async function dispatchOutboundProviderCall(params: {
  cfg: OutboundPhoneSettingsValue;
  account: string;
  calleeName: string;
  toNumber: string;
  systemPrompt: string;
  initialGreeting?: string | null;
  keys: ProviderKeys;
  data: OutboundPhoneStore;
  client: typeof agentPhoneClient;
  vapi: typeof vapiClient;
  webhookBaseUrl: (() => string | null) | null;
}): Promise<UnifiedOutboundSnapshot> {
  const {
    cfg,
    account,
    calleeName,
    toNumber,
    systemPrompt,
    initialGreeting,
    keys,
    data,
    client,
    vapi,
    webhookBaseUrl,
  } = params;
  if (cfg.provider === 'vapi') {
    const apiKey = keys.get(account, 'outbound-phone:vapi');
    if (!apiKey) throw new Error('Vapi API key is missing. Add it in Settings → Phone.');
    let phoneNumberId = cfg.phoneNumberId;
    if (!phoneNumberId) {
      const first = (await vapi.listPhoneNumbers(apiKey))[0];
      if (first) {
        phoneNumberId = first.id;
        data.saveSettings(account, { phoneNumberId: first.id, phoneNumber: first.number });
      }
    }
    if (!phoneNumberId) {
      throw new Error(
        'No Vapi phone number selected. Import a Twilio/Telnyx BYOC number or add a Vapi number, then select it in Settings → Phone.',
      );
    }
    const row = data.settingsRow(account);
    const base = webhookBaseUrl?.()?.replace(/\/+$/, '') || null;
    return vapi.placeCall(apiKey, {
      phoneNumberId,
      toNumber,
      calleeName,
      systemPrompt,
      initialGreeting,
      voiceId: cfg.voiceId,
      transferNumber: cfg.transferNumber,
      serverUrl: base ? `${base}/api/phone/webhooks/vapi` : null,
      webhookSecret: row?.webhookSecret ?? null,
    });
  }
  if (cfg.provider !== 'agentphone') {
    throw new Error(
      `Provider "${cfg.provider}" is not active on this server yet. Switch to Vapi or AgentPhone in Settings → Phone.`,
    );
  }
  const apiKey = keys.get(account, 'outbound-phone:agentphone');
  if (!apiKey) throw new Error('AgentPhone API key is missing. Add it in Settings → Phone.');
  let agentId = cfg.agentId;
  if (!agentId) {
    const info = await client.inspectAccount(apiKey);
    agentId = info.agentId;
    if (agentId || info.phoneNumber) {
      data.saveSettings(account, {
        ...(agentId ? { agentId } : {}),
        ...(info.phoneNumber ? { phoneNumber: info.phoneNumber } : {}),
      });
    }
  }
  if (!agentId) {
    throw new Error(
      'No AgentPhone agent found on your account. Create one in AgentPhone or complete signup in Settings → Phone.',
    );
  }
  return client.placeCall(apiKey, {
    agentId,
    toNumber,
    systemPrompt,
    initialGreeting,
  });
}
