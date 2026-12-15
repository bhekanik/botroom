import type { OutboundCallStatusValue, OutboundCallTurnValue } from '../../contracts/index.ts';

const AGENTPHONE_BASE = 'https://api.agentphone.ai';
const TIMEOUT_MS = 20_000;

export type AgentPhoneSignUpResult = {
  verificationId: string;
  email: string;
  expiresAt: string | null;
  message: string;
};

export type AgentPhoneVerifyResult = {
  accountId: string;
  agentId: string;
  numberId: string;
  phoneNumber: string;
  apiKey: string;
};

export type AgentPhoneAccountInfo = {
  agentId: string | null;
  phoneNumber: string | null;
};

export type AgentPhoneCallSnapshot = {
  providerCallId: string;
  fromNumber: string | null;
  status: OutboundCallStatusValue;
  durationSec: number;
  transcript: OutboundCallTurnValue[];
  error: string | null;
};

async function requestJson(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH'; apiKey?: string; body?: unknown },
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${AGENTPHONE_BASE}${path}`, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      const raw = text ? JSON.parse(text) : {};
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        parsed = raw as Record<string, unknown>;
      }
    } catch {
      parsed = {};
    }
    if (!response.ok) {
      const msg =
        (typeof parsed.message === 'string' && parsed.message) ||
        (typeof parsed.error === 'string' && parsed.error) ||
        `AgentPhone returned HTTP ${response.status}.`;
      throw new Error(msg);
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

export function mapAgentPhoneStatus(raw: unknown): OutboundCallStatusValue {
  const value = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (value === 'completed' || value === 'ended' || value === 'done') return 'completed';
  if (
    value === 'failed' ||
    value === 'error' ||
    value === 'busy' ||
    value === 'no-answer' ||
    value === 'no_answer' ||
    value === 'canceled' ||
    value === 'cancelled'
  ) {
    return 'failed';
  }
  if (
    value === 'in-progress' ||
    value === 'in_progress' ||
    value === 'answered' ||
    value === 'active'
  ) {
    return 'in_progress';
  }
  return 'dialing';
}

export function parseAgentPhoneTranscript(raw: unknown): OutboundCallTurnValue[] {
  if (!Array.isArray(raw)) return [];
  const turns: OutboundCallTurnValue[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const text =
      (typeof record.text === 'string' && record.text.trim()) ||
      (typeof record.content === 'string' && record.content.trim()) ||
      (typeof record.utterance === 'string' && record.utterance.trim()) ||
      '';
    if (!text) continue;
    const speaker =
      (typeof record.speaker === 'string' && record.speaker.trim()) ||
      (typeof record.role === 'string' && record.role.trim()) ||
      'speaker';
    const timestamp =
      typeof record.timestamp === 'string'
        ? record.timestamp
        : typeof record.createdAt === 'string'
          ? record.createdAt
          : null;
    turns.push({ speaker, text, timestamp });
  }
  return turns;
}

export const agentPhoneClient = {
  async signUp(email: string, agentName = 'botroom-assistant'): Promise<AgentPhoneSignUpResult> {
    const body = await requestJson('/v0/agent/sign-up', {
      method: 'POST',
      body: { human_email: email, agent_name: agentName },
    });
    const verificationId = typeof body.verification_id === 'string' ? body.verification_id : '';
    if (!verificationId) throw new Error('AgentPhone did not return a verification ID.');
    return {
      verificationId,
      email: typeof body.human_email === 'string' ? body.human_email : email,
      expiresAt: typeof body.expires_at === 'string' ? body.expires_at : null,
      message:
        typeof body.message === 'string'
          ? body.message
          : 'Verification code sent to your email. Enter the 6-digit code to finish setup.',
    };
  },

  async verify(verificationId: string, otpCode: string): Promise<AgentPhoneVerifyResult> {
    const body = await requestJson('/v0/agent/verify', {
      method: 'POST',
      body: { verification_id: verificationId, otp_code: otpCode },
    });
    const apiKey = typeof body.api_key === 'string' ? body.api_key : '';
    const agentId = typeof body.agent_id === 'string' ? body.agent_id : '';
    const phoneNumber = typeof body.phone_number === 'string' ? body.phone_number : '';
    if (!apiKey) throw new Error('AgentPhone verification did not return an API key.');
    return {
      accountId: typeof body.account_id === 'string' ? body.account_id : '',
      agentId,
      numberId: typeof body.number_id === 'string' ? body.number_id : '',
      phoneNumber,
      apiKey,
    };
  },

  async inspectAccount(apiKey: string): Promise<AgentPhoneAccountInfo> {
    const [agentsRes, numbersRes] = await Promise.all([
      requestJson('/v1/agents', { apiKey }),
      requestJson('/v1/numbers', { apiKey }),
    ]);
    const agentList = Array.isArray(agentsRes.data)
      ? agentsRes.data
      : Array.isArray(agentsRes.agents)
        ? agentsRes.agents
        : [];
    const numberList = Array.isArray(numbersRes.data)
      ? numbersRes.data
      : Array.isArray(numbersRes.numbers)
        ? numbersRes.numbers
        : [];
    const firstAgent = agentList[0] as Record<string, unknown> | undefined;
    const firstNumber = numberList[0] as Record<string, unknown> | undefined;
    const agentId =
      (typeof firstAgent?.id === 'string' && firstAgent.id) ||
      (typeof firstNumber?.agentId === 'string' && firstNumber.agentId) ||
      (typeof firstNumber?.agent_id === 'string' && firstNumber.agent_id) ||
      null;
    const phoneNumber =
      (typeof firstNumber?.phoneNumber === 'string' && firstNumber.phoneNumber) ||
      (typeof firstNumber?.phone_number === 'string' && firstNumber.phone_number) ||
      (typeof firstNumber?.number === 'string' && firstNumber.number) ||
      null;
    return { agentId, phoneNumber };
  },

  async syncTransferNumber(
    apiKey: string,
    agentId: string,
    transferNumber: string | null,
  ): Promise<void> {
    if (!agentId) return;
    await requestJson(`/v1/agents/${encodeURIComponent(agentId)}`, {
      method: 'PATCH',
      apiKey,
      body: { transferNumber: transferNumber ?? '' },
    });
  },

  async placeCall(
    apiKey: string,
    input: {
      agentId: string;
      toNumber: string;
      systemPrompt: string;
      initialGreeting?: string | null;
    },
  ): Promise<AgentPhoneCallSnapshot> {
    const body = await requestJson('/v1/calls', {
      method: 'POST',
      apiKey,
      body: {
        agentId: input.agentId,
        toNumber: input.toNumber,
        systemPrompt: input.systemPrompt,
        ...(input.initialGreeting?.trim() ? { initialGreeting: input.initialGreeting.trim() } : {}),
      },
    });
    const record =
      body.data && typeof body.data === 'object' && !Array.isArray(body.data)
        ? (body.data as Record<string, unknown>)
        : body;
    const providerCallId = typeof record.id === 'string' ? record.id : '';
    if (!providerCallId) throw new Error('AgentPhone did not return a call ID.');
    return {
      providerCallId,
      fromNumber: typeof record.fromNumber === 'string' ? record.fromNumber : null,
      status: mapAgentPhoneStatus(record.status),
      durationSec:
        typeof record.duration === 'number' ? Math.max(0, Math.round(record.duration)) : 0,
      transcript: parseAgentPhoneTranscript(record.transcripts ?? record.transcript),
      error: typeof record.error === 'string' ? record.error : null,
    };
  },

  async getCall(apiKey: string, providerCallId: string): Promise<AgentPhoneCallSnapshot> {
    const body = await requestJson(`/v1/calls/${encodeURIComponent(providerCallId)}`, { apiKey });
    const record =
      body.data && typeof body.data === 'object' && !Array.isArray(body.data)
        ? (body.data as Record<string, unknown>)
        : body;
    const rawDuration =
      typeof record.durationSeconds === 'number'
        ? record.durationSeconds
        : typeof record.duration === 'number'
          ? record.duration
          : 0;
    return {
      providerCallId: typeof record.id === 'string' ? record.id : providerCallId,
      fromNumber: typeof record.fromNumber === 'string' ? record.fromNumber : null,
      status: mapAgentPhoneStatus(record.status),
      durationSec: Math.max(0, Math.round(rawDuration)),
      transcript: parseAgentPhoneTranscript(record.transcripts ?? record.transcript),
      error: typeof record.error === 'string' ? record.error : null,
    };
  },
};
