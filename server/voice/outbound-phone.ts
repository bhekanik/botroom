import { randomBytes, randomUUID } from 'node:crypto';
import type {
  OutboundCallRecordValue,
  OutboundPhoneNumberValue,
  OutboundPhoneProviderIdValue,
  OutboundPhoneSettingsValue,
} from '../../contracts/index.ts';
import type { Store } from '../store/index.ts';
import type { ProviderKeys } from '../vault/index.ts';
import { agentPhoneClient } from './outbound-phone-agentphone.ts';
import {
  DEFAULT_DISCLOSURE_PREFIX,
  buildOutboundSystemPrompt,
  capabilitiesForProvider,
  normalizeE164,
  refusalForOutboundNumber,
} from './outbound-phone-rules.ts';
import {
  OutboundPhoneStore,
  buildOutboundCallSummaryPrompt,
  parseOutboundTranscript,
  providerId,
  rowToOutboundCall,
  type OutboundCallRow,
} from './outbound-phone-store.ts';
import { dispatchOutboundProviderCall } from './outbound-phone-dispatch.ts';
import { vapiClient } from './outbound-phone-vapi.ts';
import {
  matchAgentPhoneWebhook,
  matchVapiWebhook,
  type UnifiedOutboundSnapshot,
} from './outbound-phone-webhooks.ts';

export { buildOutboundCallSummaryPrompt };
export type OutboundPhoneClient = typeof agentPhoneClient;
export type OutboundVapiClient = typeof vapiClient;

const POLL_MS = 5_000;
const MAX_POLL_AGE_MS = 30 * 60_000;
const keyNameFor = (provider: OutboundPhoneProviderIdValue) => `outbound-phone:${provider}`;

export class OutboundPhone {
  declare data: OutboundPhoneStore;
  declare keys: ProviderKeys;
  declare now: () => number;
  declare client: OutboundPhoneClient;
  declare vapi: OutboundVapiClient;
  declare webhookBaseUrl: (() => string | null) | null;
  declare onCallFinished: ((account: string, call: OutboundCallRecordValue) => void) | null;
  declare onChanged: (() => void) | null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private closed = false;

  constructor(
    store: Store,
    keys: ProviderKeys,
    {
      now = Date.now,
      client = agentPhoneClient,
      vapi = vapiClient,
      webhookBaseUrl = null,
    }: {
      now?: () => number;
      client?: OutboundPhoneClient;
      vapi?: OutboundVapiClient;
      webhookBaseUrl?: (() => string | null) | null;
    } = {},
  ) {
    this.data = new OutboundPhoneStore(store.db, now);
    this.keys = keys;
    this.now = now;
    this.client = client;
    this.vapi = vapi;
    this.webhookBaseUrl = webhookBaseUrl;
    this.onCallFinished = null;
    this.onChanged = null;
  }

  close(): void {
    this.closed = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  settings(account: string): OutboundPhoneSettingsValue {
    const row = this.data.settingsRow(account);
    const provider = providerId(row?.provider);
    const keyStatus = this.keys.status(account, keyNameFor(provider));
    return {
      provider,
      connected: keyStatus.connected,
      readable: keyStatus.connected ? keyStatus.readable : false,
      keyLast4: keyStatus.connected ? keyStatus.last4 : null,
      phoneNumber: row?.phoneNumber ?? null,
      phoneNumberId: row?.phoneNumberId ?? null,
      agentId: row?.agentId ?? null,
      voiceId: row?.voiceId ?? null,
      transferNumber: row?.transferNumber ?? null,
      disclosurePrefix: row?.disclosurePrefix ?? DEFAULT_DISCLOSURE_PREFIX,
      capabilities: capabilitiesForProvider(provider),
    };
  }

  async updateSettings(
    account: string,
    input: {
      provider?: OutboundPhoneProviderIdValue;
      transferNumber?: string | null;
      disclosurePrefix?: string;
      phoneNumber?: string | null;
      phoneNumberId?: string | null;
      agentId?: string | null;
      voiceId?: string | null;
    },
  ): Promise<OutboundPhoneSettingsValue> {
    let transferNumber = input.transferNumber;
    if (typeof transferNumber === 'string') {
      const trimmed = transferNumber.trim();
      if (!trimmed) {
        transferNumber = null;
      } else {
        const normalized = normalizeE164(trimmed);
        if (!normalized)
          throw new Error('Transfer number must be in E.164 format (for example +447700900123).');
        transferNumber = normalized;
      }
    }
    let phoneNumber = input.phoneNumber;
    if (typeof phoneNumber === 'string') {
      const trimmed = phoneNumber.trim();
      phoneNumber = trimmed ? (normalizeE164(trimmed) ?? trimmed) : null;
    }
    const row = this.data.saveSettings(account, {
      ...(input.provider ? { provider: input.provider } : {}),
      ...(transferNumber !== undefined ? { transferNumber } : {}),
      ...(input.disclosurePrefix !== undefined
        ? { disclosurePrefix: input.disclosurePrefix.trim() || DEFAULT_DISCLOSURE_PREFIX }
        : {}),
      ...(phoneNumber !== undefined ? { phoneNumber } : {}),
      ...(input.phoneNumberId !== undefined
        ? { phoneNumberId: input.phoneNumberId?.trim() || null }
        : {}),
      ...(input.agentId !== undefined ? { agentId: input.agentId?.trim() || null } : {}),
      ...(input.voiceId !== undefined ? { voiceId: input.voiceId?.trim() || null } : {}),
    });
    if (row.provider === 'agentphone' && row.agentId && transferNumber !== undefined) {
      const apiKey = this.keys.get(account, keyNameFor('agentphone'));
      if (apiKey) {
        try {
          await this.client.syncTransferNumber(apiKey, row.agentId, row.transferNumber);
        } catch {}
      }
    }
    this.onChanged?.();
    return this.settings(account);
  }

  async setApiKey(
    account: string,
    provider: OutboundPhoneProviderIdValue,
    apiKey: string,
  ): Promise<OutboundPhoneSettingsValue> {
    const trimmed = apiKey.trim();
    if (!trimmed) throw new Error('Paste your API key.');
    const existing = this.data.settingsRow(account);
    let agentId: string | null | undefined;
    let phoneNumber: string | null | undefined;
    let phoneNumberId: string | null | undefined;
    if (provider === 'agentphone') {
      const info = await this.client.inspectAccount(trimmed);
      agentId = info.agentId;
      phoneNumber = info.phoneNumber;
    } else if (provider === 'vapi') {
      const numbers = await this.vapi.listPhoneNumbers(trimmed);
      const preferred =
        numbers.find((item) => item.id === existing?.phoneNumberId) ?? numbers[0] ?? null;
      if (preferred) {
        phoneNumberId = preferred.id;
        phoneNumber = preferred.number;
      }
    }
    const webhookSecret = existing?.webhookSecret || randomBytes(24).toString('hex');
    this.keys.set(account, keyNameFor(provider), trimmed);
    this.data.saveSettings(account, {
      provider,
      webhookSecret,
      ...(agentId !== undefined ? { agentId } : {}),
      ...(phoneNumber !== undefined ? { phoneNumber } : {}),
      ...(phoneNumberId !== undefined ? { phoneNumberId } : {}),
    });
    this.onChanged?.();
    return this.settings(account);
  }

  removeApiKey(
    account: string,
    provider?: OutboundPhoneProviderIdValue,
  ): OutboundPhoneSettingsValue {
    const active = provider ?? providerId(this.data.settingsRow(account)?.provider);
    this.keys.remove(account, keyNameFor(active));
    this.onChanged?.();
    return this.settings(account);
  }

  async listPhoneNumbers(account: string): Promise<OutboundPhoneNumberValue[]> {
    const cfg = this.settings(account);
    if (!cfg.connected || !cfg.readable) return [];
    if (cfg.provider === 'vapi') {
      const apiKey = this.keys.get(account, keyNameFor('vapi'));
      return apiKey ? this.vapi.listPhoneNumbers(apiKey) : [];
    }
    if (cfg.provider === 'agentphone' && cfg.phoneNumber) {
      return [
        {
          id: cfg.agentId || 'agentphone-default',
          number: cfg.phoneNumber,
          label: 'AgentPhone starter number',
          provider: 'agentphone',
        },
      ];
    }
    return [];
  }

  async startAgentPhoneSignUp(email: string, agentName?: string) {
    return this.client.signUp(email, agentName);
  }

  async verifyAgentPhoneSignUp(
    account: string,
    verificationId: string,
    otpCode: string,
  ): Promise<OutboundPhoneSettingsValue> {
    const verified = await this.client.verify(verificationId, otpCode);
    this.keys.set(account, keyNameFor('agentphone'), verified.apiKey);
    this.data.saveSettings(account, {
      provider: 'agentphone',
      agentId: verified.agentId || null,
      phoneNumber: verified.phoneNumber || null,
    });
    this.onChanged?.();
    return this.settings(account);
  }

  listCalls(account: string, botId?: string | null): OutboundCallRecordValue[] {
    return this.data.listCalls(account, botId).map(rowToOutboundCall);
  }

  getCall(account: string, callId: string): OutboundCallRecordValue | null {
    const row = this.data.getCallRow(account, callId);
    return row ? rowToOutboundCall(row) : null;
  }

  listenTarget(account: string, callId: string): { callId: string; listenUrl: string } | null {
    const row = this.data.getCallRow(account, callId);
    if (!row || (row.status !== 'dialing' && row.status !== 'in_progress')) return null;
    if (!row.listenUrl || !/^wss?:\/\//i.test(row.listenUrl)) return null;
    return { callId: row.id, listenUrl: row.listenUrl };
  }

  async placeCall(input: {
    account: string;
    botId: string;
    botName: string;
    chatId: string;
    toNumber: string;
    calleeName: string;
    goal: string;
    allowedDetails?: string | null;
    canCommit: boolean;
    initialGreeting?: string | null;
    ownerName?: string | null;
  }): Promise<OutboundCallRecordValue> {
    const refusal = refusalForOutboundNumber(input.toNumber);
    if (refusal) throw new Error(refusal);
    const toNumber = normalizeE164(input.toNumber)!;
    const cfg = this.settings(input.account);
    if (!cfg.connected || !cfg.readable) {
      throw new Error(
        'Outbound phone calling is not connected yet. Add your phone provider in Settings → Phone first.',
      );
    }
    const systemPrompt = buildOutboundSystemPrompt({
      calleeName: input.calleeName,
      goal: input.goal,
      allowedDetails: input.allowedDetails,
      canCommit: input.canCommit,
      disclosurePrefix: cfg.disclosurePrefix,
      transferNumber: cfg.transferNumber,
      ownerName: input.ownerName,
    });
    const remote = await dispatchOutboundProviderCall({
      cfg,
      account: input.account,
      calleeName: input.calleeName,
      toNumber,
      systemPrompt,
      initialGreeting: input.initialGreeting,
      keys: this.keys,
      data: this.data,
      client: this.client,
      vapi: this.vapi,
      webhookBaseUrl: this.webhookBaseUrl,
    });
    const id = randomUUID();
    const at = this.now();
    this.data.insertCall({
      id,
      account: input.account,
      botId: input.botId,
      botName: input.botName,
      chatId: input.chatId,
      provider: cfg.provider,
      providerCallId: remote.providerCallId,
      toNumber,
      fromNumber: remote.fromNumber ?? cfg.phoneNumber,
      calleeName: input.calleeName.trim() || toNumber,
      goal: input.goal.trim(),
      canCommit: input.canCommit ? 1 : 0,
      status: remote.status,
      durationSec: remote.durationSec,
      transcript: JSON.stringify(remote.transcript),
      summary: null,
      error: remote.error,
      listenUrl: remote.listenUrl ?? null,
      controlUrl: remote.controlUrl ?? null,
      createdAt: at,
      updatedAt: at,
      completedAt: remote.status === 'completed' || remote.status === 'failed' ? at : null,
    });
    const created = this.getCall(input.account, id)!;
    this.ensurePoller();
    this.onChanged?.();
    return created;
  }

  async refreshCall(account: string, callId: string): Promise<OutboundCallRecordValue> {
    const row = this.data.getCallRow(account, callId);
    if (!row) throw new Error('Outbound call not found.');
    if (!row.providerCallId) return rowToOutboundCall(row);
    if (row.provider === 'vapi') {
      const apiKey = this.keys.get(account, keyNameFor('vapi'));
      if (!apiKey) return rowToOutboundCall(row);
      return this.applySnapshot(row, await this.vapi.getCall(apiKey, row.providerCallId));
    }
    if (row.provider === 'agentphone') {
      const apiKey = this.keys.get(account, keyNameFor('agentphone'));
      if (!apiKey) return rowToOutboundCall(row);
      return this.applySnapshot(row, await this.client.getCall(apiKey, row.providerCallId));
    }
    return rowToOutboundCall(row);
  }

  async controlCall(
    account: string,
    callId: string,
    input: { action: 'hangup' | 'transfer' | 'steer'; message?: string; transferNumber?: string },
  ): Promise<{
    call: OutboundCallRecordValue;
    action: 'hangup' | 'transfer' | 'steer';
    message: string;
  }> {
    const row = this.data.getCallRow(account, callId);
    if (!row) throw new Error('Outbound call not found.');
    if (row.status === 'completed' || row.status === 'failed') {
      throw new Error('That call has already ended.');
    }
    if (row.provider !== 'vapi' || !row.controlUrl) {
      throw new Error(
        `Live "${input.action}" control requires a live-control provider (Vapi). Switch to Vapi in Settings → Phone for Live Listen, Instant Takeover, and Mid-Call Whisper.`,
      );
    }
    let transferNumber: string | undefined;
    if (input.action === 'transfer') {
      const raw = input.transferNumber?.trim() || this.settings(account).transferNumber || '';
      if (!raw) throw new Error('Set your mobile transfer number in Settings → Phone first.');
      const refusal = refusalForOutboundNumber(raw);
      if (refusal) throw new Error(refusal);
      transferNumber = normalizeE164(raw)!;
    }
    await this.vapi.controlCall(row.controlUrl, {
      action: input.action,
      message: input.message,
      transferNumber,
    });
    const updated =
      input.action === 'hangup'
        ? this.applySnapshot(row, {
            providerCallId: row.providerCallId ?? '',
            fromNumber: row.fromNumber,
            status: 'completed',
            durationSec: row.durationSec,
            transcript: parseOutboundTranscript(row.transcript),
            error: null,
          })
        : rowToOutboundCall(row);
    const message =
      input.action === 'hangup'
        ? 'Call ended.'
        : input.action === 'transfer'
          ? `Transferring live call to ${transferNumber}.`
          : 'Whisper sent to your bot.';
    return { call: updated, action: input.action, message };
  }

  handleAgentPhoneWebhook(
    rawBody: string,
    signatureHeader: string | undefined,
  ): { accepted: boolean; callId: string | null } {
    const match = matchAgentPhoneWebhook(this.data, rawBody, signatureHeader);
    if (!match) return { accepted: false, callId: null };
    return { accepted: true, callId: this.applySnapshot(match.row, match.snapshot).id };
  }

  handleVapiWebhook(
    rawBody: string,
    secretHeader: string | undefined,
  ): { accepted: boolean; callId: string | null } {
    const match = matchVapiWebhook(this.data, rawBody, secretHeader);
    if (!match) return { accepted: false, callId: null };
    return { accepted: true, callId: this.applySnapshot(match.row, match.snapshot).id };
  }

  private applySnapshot(
    row: OutboundCallRow,
    snapshot: UnifiedOutboundSnapshot,
  ): OutboundCallRecordValue {
    const wasTerminal = row.status === 'completed' || row.status === 'failed';
    const isTerminal = snapshot.status === 'completed' || snapshot.status === 'failed';
    const at = this.now();
    const transcript =
      snapshot.transcript.length > 0
        ? snapshot.transcript
        : parseOutboundTranscript(row.transcript);
    this.data.updateCallSnapshot(row.id, {
      status: snapshot.status,
      fromNumber: snapshot.fromNumber ?? row.fromNumber,
      durationSec: Math.max(row.durationSec, snapshot.durationSec),
      transcript,
      error: snapshot.error ?? row.error,
      listenUrl: snapshot.listenUrl ?? null,
      controlUrl: snapshot.controlUrl ?? null,
      updatedAt: at,
      completedAt: isTerminal ? at : null,
    });
    const updated = this.getCall(row.account, row.id)!;
    this.onChanged?.();
    if (!wasTerminal && isTerminal) {
      this.onCallFinished?.(row.account, updated);
    }
    return updated;
  }

  private ensurePoller(): void {
    if (this.closed || this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.pollActive();
    }, POLL_MS);
    this.pollTimer.unref();
  }

  async pollActive(): Promise<void> {
    if (this.closed || this.polling) return;
    this.polling = true;
    try {
      const rows = this.data.listActiveCalls();
      if (!rows.length) {
        if (this.pollTimer) {
          clearInterval(this.pollTimer);
          this.pollTimer = null;
        }
        return;
      }
      const cutoff = this.now() - MAX_POLL_AGE_MS;
      for (const row of rows) {
        if (this.closed) break;
        if (row.createdAt < cutoff) {
          this.applySnapshot(row, {
            providerCallId: row.providerCallId ?? '',
            fromNumber: row.fromNumber,
            status: 'failed',
            durationSec: row.durationSec,
            transcript: parseOutboundTranscript(row.transcript),
            error: 'Call timed out without a completion status from the provider.',
          });
          continue;
        }
        try {
          await this.refreshCall(row.account, row.id);
        } catch {}
      }
    } finally {
      this.polling = false;
    }
  }
}
