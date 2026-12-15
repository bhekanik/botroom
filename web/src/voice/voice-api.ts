import {
  parseVoiceTranscript,
  parseBrowserVoice,
  parseVoicePrepared,
  type VoicePrepared,
  type VoiceTranscript,
} from '../../../contracts/generated/client.generated.mjs';
import { ApiError, v1Failure } from '@/data';
import { BrowserVoiceFallback } from './player';

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init);
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError('Cannot connect to Botroom.', { network: true });
  }
}
const scope = (chatId: string | null) => (chatId ? `?chat=${encodeURIComponent(chatId)}` : '');

async function readV1(response: Response): Promise<unknown> {
  const data: unknown = await response.json().catch((error: unknown) => {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    return undefined;
  });
  if (data === undefined)
    throw new ApiError(
      response.ok ? 'Botroom sent an unreadable response.' : `Request failed (${response.status}).`,
      { status: response.status },
    );
  if (!response.ok) throw v1Failure(response.status, data);
  return data && typeof data === 'object' && 'data' in data ? data.data : undefined;
}

export async function transcribe(
  blob: Blob,
  { context, chatId, signal }: { context: string; chatId: string | null; signal: AbortSignal },
): Promise<VoiceTranscript> {
  const response = await send(`/api/v1/voice/transcribe${scope(chatId)}`, {
    method: 'POST',
    headers: { 'Content-Type': blob.type || 'audio/webm', 'X-Botroom-Context': context },
    body: blob,
    signal,
  });
  return parseVoiceTranscript(await readV1(response));
}

export async function fetchSpeech(
  text: string,
  {
    context,
    chatId,
    signal,
    provider,
    voice,
  }: {
    context: string;
    chatId: string | null;
    signal: AbortSignal;
    provider?: string;
    voice?: string | null;
  },
): Promise<Blob> {
  const payload: { text: string; provider?: string; voice?: string } = { text };
  if (provider) payload.provider = provider;
  if (voice) payload.voice = voice;
  const response = await send(`/api/v1/voice/speak${scope(chatId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Botroom-Context': context },
    body: JSON.stringify(payload),
    signal,
  });
  if (!response.ok) await readV1(response);
  if ((response.headers.get('content-type') ?? '').startsWith('application/json')) {
    const data = parseBrowserVoice(await readV1(response));
    throw new BrowserVoiceFallback(data.reason);
  }
  const blob = await response.blob();
  if (!blob.type.startsWith('audio/') || !blob.size)
    throw new ApiError('Botroom sent something that isn’t audio.', { status: response.status });
  return blob;
}

export async function prepareSpeech(
  text: string,
  {
    context,
    chatId,
    mode = 'full',
    signal,
  }: {
    context: string;
    chatId: string | null;
    mode?: 'full' | 'block';
    signal: AbortSignal;
  },
): Promise<VoicePrepared> {
  const response = await send(`/api/v1/voice/prepare${scope(chatId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Botroom-Context': context },
    body: JSON.stringify({ text, mode }),
    signal,
  });
  return parseVoicePrepared(await readV1(response));
}

export async function transcribeWith(
  blob: Blob,
  provider: string,
  { context, signal }: { context: string; signal: AbortSignal },
): Promise<VoiceTranscript> {
  const response = await send(`/api/v1/voice/transcribe?provider=${encodeURIComponent(provider)}`, {
    method: 'POST',
    headers: { 'Content-Type': blob.type || 'audio/webm', 'X-Botroom-Context': context },
    body: blob,
    signal,
  });
  return parseVoiceTranscript(await readV1(response));
}
