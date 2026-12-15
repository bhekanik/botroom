import type {
  OutboundCallStatusValue,
  OutboundCallTurnValue,
  OutboundPhoneNumberValue,
} from '../../contracts/index.ts';

const VAPI_BASE = 'https://api.vapi.ai';
const TIMEOUT_MS = 20_000;

export type VapiCallSnapshot = {
  providerCallId: string;
  fromNumber: string | null;
  status: OutboundCallStatusValue;
  durationSec: number;
  transcript: OutboundCallTurnValue[];
  error: string | null;
  listenUrl: string | null;
  controlUrl: string | null;
};

async function requestVapi(
  url: string,
  options: { method?: 'GET' | 'POST'; apiKey?: string; body?: unknown },
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed: unknown = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }
    if (!response.ok) {
      const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
      const msg =
        (typeof obj.message === 'string' && obj.message) ||
        (Array.isArray(obj.message) && typeof obj.message[0] === 'string' && obj.message[0]) ||
        (typeof obj.error === 'string' && obj.error) ||
        `Vapi returned HTTP ${response.status}.`;
      throw new Error(msg);
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

export function mapVapiStatus(raw: unknown, endedReason?: unknown): OutboundCallStatusValue {
  const value = typeof raw === 'string' ? raw.toLowerCase() : '';
  const reason = typeof endedReason === 'string' ? endedReason.toLowerCase() : '';
  if (value === 'ended') {
    if (
      reason.includes('error') ||
      reason.includes('failed') ||
      reason.includes('busy') ||
      reason.includes('did-not-answer') ||
      reason.includes('no-answer')
    ) {
      return 'failed';
    }
    return 'completed';
  }
  if (value === 'in-progress' || value === 'in_progress' || value === 'forwarding') {
    return 'in_progress';
  }
  return 'dialing';
}

export function parseVapiTranscript(
  messagesRaw: unknown,
  transcriptText?: unknown,
): OutboundCallTurnValue[] {
  const turns: OutboundCallTurnValue[] = [];
  if (Array.isArray(messagesRaw)) {
    for (const item of messagesRaw) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const role = typeof record.role === 'string' ? record.role.toLowerCase() : '';
      if (role === 'system' || role === 'tool_calls' || role === 'tool_call_result') continue;
      const text =
        (typeof record.message === 'string' && record.message.trim()) ||
        (typeof record.content === 'string' && record.content.trim()) ||
        '';
      if (!text) continue;
      const speaker =
        role === 'bot' || role === 'assistant'
          ? 'assistant'
          : role === 'user' || role === 'customer'
            ? 'callee'
            : role || 'speaker';
      const timestamp =
        typeof record.time === 'number'
          ? new Date(record.time).toISOString()
          : typeof record.timestamp === 'string'
            ? record.timestamp
            : null;
      turns.push({ speaker, text, timestamp });
    }
    if (turns.length) return turns;
  }
  if (typeof transcriptText === 'string' && transcriptText.trim()) {
    for (const rawLine of transcriptText.split('\n')) {
      const line = rawLine.trim();
      if (!line) continue;
      const idx = line.indexOf(':');
      if (idx > 0 && idx < 24) {
        const who = line.slice(0, idx).trim().toLowerCase();
        const text = line.slice(idx + 1).trim();
        if (!text) continue;
        turns.push({
          speaker: who === 'ai' || who === 'assistant' || who === 'bot' ? 'assistant' : 'callee',
          text,
          timestamp: null,
        });
      } else {
        turns.push({ speaker: 'speaker', text: line, timestamp: null });
      }
    }
  }
  return turns;
}

export function parseVapiCallObject(
  record: Record<string, unknown>,
  fallbackId = '',
): VapiCallSnapshot {
  const monitor =
    record.monitor && typeof record.monitor === 'object'
      ? (record.monitor as Record<string, unknown>)
      : {};
  const artifact =
    record.artifact && typeof record.artifact === 'object'
      ? (record.artifact as Record<string, unknown>)
      : {};
  const phoneNumberObj =
    record.phoneNumber && typeof record.phoneNumber === 'object'
      ? (record.phoneNumber as Record<string, unknown>)
      : {};
  const startedAt = typeof record.startedAt === 'string' ? Date.parse(record.startedAt) : NaN;
  const endedAt = typeof record.endedAt === 'string' ? Date.parse(record.endedAt) : NaN;
  const computedDuration =
    Number.isFinite(startedAt) && Number.isFinite(endedAt) && endedAt >= startedAt
      ? Math.round((endedAt - startedAt) / 1000)
      : 0;
  const durationSec =
    typeof record.durationSeconds === 'number'
      ? Math.max(0, Math.round(record.durationSeconds))
      : computedDuration;
  const endedReason = typeof record.endedReason === 'string' ? record.endedReason : null;
  const status = mapVapiStatus(record.status, endedReason);
  return {
    providerCallId: typeof record.id === 'string' ? record.id : fallbackId,
    fromNumber:
      (typeof phoneNumberObj.number === 'string' && phoneNumberObj.number) ||
      (typeof record.fromNumber === 'string' && record.fromNumber) ||
      null,
    status,
    durationSec,
    transcript: parseVapiTranscript(
      artifact.messages ?? record.messages,
      artifact.transcript ?? record.transcript,
    ),
    error: status === 'failed' ? endedReason || 'Call failed.' : null,
    listenUrl: typeof monitor.listenUrl === 'string' ? monitor.listenUrl : null,
    controlUrl: typeof monitor.controlUrl === 'string' ? monitor.controlUrl : null,
  };
}

function resolveVapiVoice(voiceId: string | null | undefined): {
  provider: string;
  voiceId: string;
} {
  const raw = (voiceId ?? '').trim();
  if (!raw) return { provider: 'openai', voiceId: 'shimmer' };
  const colon = raw.indexOf(':');
  if (colon > 0) {
    const provider = raw.slice(0, colon).trim();
    const id = raw.slice(colon + 1).trim();
    if (provider && id) return { provider, voiceId: id };
  }
  return { provider: 'openai', voiceId: raw };
}

export const vapiClient = {
  async listPhoneNumbers(apiKey: string): Promise<OutboundPhoneNumberValue[]> {
    const res = await requestVapi(`${VAPI_BASE}/phone-number`, { apiKey });
    const list = Array.isArray(res) ? res : [];
    const numbers: OutboundPhoneNumberValue[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const id = typeof record.id === 'string' ? record.id : '';
      const number =
        (typeof record.number === 'string' && record.number) ||
        (typeof record.sipUri === 'string' && record.sipUri) ||
        '';
      if (!id || !number) continue;
      numbers.push({
        id,
        number,
        label: typeof record.name === 'string' && record.name.trim() ? record.name.trim() : null,
        provider: typeof record.provider === 'string' ? record.provider : null,
      });
    }
    numbers.sort((a, b) => {
      const aUk = a.number.startsWith('+44') ? 0 : 1;
      const bUk = b.number.startsWith('+44') ? 0 : 1;
      return aUk - bUk;
    });
    return numbers;
  },

  async placeCall(
    apiKey: string,
    input: {
      phoneNumberId: string;
      toNumber: string;
      calleeName: string;
      systemPrompt: string;
      initialGreeting?: string | null;
      voiceId?: string | null;
      transferNumber?: string | null;
      serverUrl?: string | null;
      webhookSecret?: string | null;
    },
  ): Promise<VapiCallSnapshot> {
    const assistant: Record<string, unknown> = {
      model: {
        provider: 'openai',
        model: 'gpt-4o',
        messages: [{ role: 'system', content: input.systemPrompt }],
      },
      voice: resolveVapiVoice(input.voiceId),
      monitorPlan: {
        listenEnabled: true,
        controlEnabled: true,
      },
      endCallFunctionEnabled: true,
    };
    if (input.initialGreeting?.trim()) {
      assistant.firstMessage = input.initialGreeting.trim();
    }
    if (input.transferNumber) {
      assistant.forwardingPhoneNumber = input.transferNumber;
    }
    if (input.serverUrl) {
      assistant.server = {
        url: input.serverUrl,
        ...(input.webhookSecret ? { secret: input.webhookSecret } : {}),
      };
    }
    const raw = await requestVapi(`${VAPI_BASE}/call`, {
      method: 'POST',
      apiKey,
      body: {
        phoneNumberId: input.phoneNumberId,
        customer: {
          number: input.toNumber,
          ...(input.calleeName.trim() ? { name: input.calleeName.trim() } : {}),
        },
        assistant,
      },
    });
    const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const snapshot = parseVapiCallObject(record);
    if (!snapshot.providerCallId) throw new Error('Vapi did not return a call ID.');
    return snapshot;
  },

  async getCall(apiKey: string, providerCallId: string): Promise<VapiCallSnapshot> {
    const raw = await requestVapi(`${VAPI_BASE}/call/${encodeURIComponent(providerCallId)}`, {
      apiKey,
    });
    const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    return parseVapiCallObject(record, providerCallId);
  },

  async controlCall(
    controlUrl: string,
    input: { action: 'hangup' | 'transfer' | 'steer'; message?: string; transferNumber?: string },
  ): Promise<void> {
    if (input.action === 'hangup') {
      await requestVapi(controlUrl, { method: 'POST', body: { type: 'end-call' } });
      return;
    }
    if (input.action === 'transfer') {
      if (!input.transferNumber) {
        throw new Error('Set your mobile transfer number in Settings → Phone before taking over.');
      }
      await requestVapi(controlUrl, {
        method: 'POST',
        body: {
          type: 'transfer',
          destination: { type: 'number', number: input.transferNumber },
          content: "I'm transferring you to my owner right now.",
        },
      });
      return;
    }
    const whisper = input.message?.trim();
    if (!whisper) throw new Error('Enter a whisper instruction to steer the bot.');
    await requestVapi(controlUrl, {
      method: 'POST',
      body: {
        type: 'add-message',
        message: {
          role: 'system',
          content: `Private owner whisper (follow immediately without reading aloud): ${whisper}`,
        },
        triggerResponseEnabled: true,
      },
    });
  },
};
