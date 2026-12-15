import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  mapAgentPhoneStatus,
  parseAgentPhoneTranscript,
  type AgentPhoneCallSnapshot,
} from './outbound-phone-agentphone.ts';
import type { OutboundCallRow, OutboundPhoneStore } from './outbound-phone-store.ts';
import { parseVapiCallObject, type VapiCallSnapshot } from './outbound-phone-vapi.ts';

export type UnifiedOutboundSnapshot = AgentPhoneCallSnapshot & {
  listenUrl?: string | null;
  controlUrl?: string | null;
};

function safeEqual(a: string, b: string): boolean {
  return (
    !!a && a.length === b.length && timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
  );
}

export function matchAgentPhoneWebhook(
  data: OutboundPhoneStore,
  rawBody: string,
  signatureHeader: string | undefined,
): { row: OutboundCallRow; snapshot: UnifiedOutboundSnapshot } | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return null;
  }
  const body =
    parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
      ? (parsed.data as Record<string, unknown>)
      : parsed;
  const providerCallId =
    (typeof body.callId === 'string' && body.callId) ||
    (typeof body.id === 'string' && body.id) ||
    null;
  if (!providerCallId) return null;
  const row = data.findByProviderCallId('agentphone', providerCallId);
  if (!row) return null;
  const cfg = data.settingsRow(row.account);
  if (cfg?.webhookSecret) {
    const provided = (signatureHeader ?? '').replace(/^sha256=/i, '').trim();
    const expected = createHmac('sha256', cfg.webhookSecret).update(rawBody).digest('hex');
    if (!safeEqual(provided, expected)) return null;
  }
  const eventType =
    typeof parsed.event === 'string'
      ? parsed.event
      : typeof parsed.type === 'string'
        ? parsed.type
        : '';
  const status = eventType === 'agent.call_ended' ? 'completed' : mapAgentPhoneStatus(body.status);
  return {
    row,
    snapshot: {
      providerCallId,
      fromNumber: typeof body.fromNumber === 'string' ? body.fromNumber : row.fromNumber,
      status,
      durationSec:
        typeof body.durationSeconds === 'number'
          ? Math.max(0, Math.round(body.durationSeconds))
          : typeof body.duration === 'number'
            ? Math.max(0, Math.round(body.duration))
            : row.durationSec,
      transcript: parseAgentPhoneTranscript(body.transcripts ?? body.transcript),
      error: typeof body.error === 'string' ? body.error : null,
    },
  };
}

export function matchVapiWebhook(
  data: OutboundPhoneStore,
  rawBody: string,
  secretHeader: string | undefined,
): { row: OutboundCallRow; snapshot: VapiCallSnapshot } | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return null;
  }
  const message =
    parsed.message && typeof parsed.message === 'object' && !Array.isArray(parsed.message)
      ? (parsed.message as Record<string, unknown>)
      : parsed;
  const callObj =
    message.call && typeof message.call === 'object' && !Array.isArray(message.call)
      ? (message.call as Record<string, unknown>)
      : {};
  const providerCallId = typeof callObj.id === 'string' ? callObj.id : null;
  if (!providerCallId) return null;
  const row = data.findByProviderCallId('vapi', providerCallId);
  if (!row) return null;
  const cfg = data.settingsRow(row.account);
  if (cfg?.webhookSecret && !safeEqual((secretHeader ?? '').trim(), cfg.webhookSecret)) {
    return null;
  }
  const type = typeof message.type === 'string' ? message.type : '';
  const merged: Record<string, unknown> = {
    ...callObj,
    ...(typeof message.status === 'string' ? { status: message.status } : {}),
    ...(type === 'end-of-call-report' ? { status: 'ended' } : {}),
    ...(typeof message.endedReason === 'string' ? { endedReason: message.endedReason } : {}),
    ...(typeof message.durationSeconds === 'number'
      ? { durationSeconds: message.durationSeconds }
      : {}),
    ...(message.artifact ? { artifact: message.artifact } : {}),
    ...(typeof message.transcript === 'string' ? { transcript: message.transcript } : {}),
  };
  return { row, snapshot: parseVapiCallObject(merged, providerCallId) };
}
