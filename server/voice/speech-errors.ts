export class VoiceError extends Error {
  declare status: number;
  declare code: string;
  failures: string[] = [];
  constructor(
    message: string,
    { status = 400, code = 'voice_error' }: { status?: number; code?: string } = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const LIMITS = Object.freeze({
  maxRecordingSeconds: 120,
  minAudioBytes: 1000,
  maxAudioBytes: 8 * 1024 * 1024,
  maxSpeakChars: 2000,
  maxSpeakBytes: 5 * 1024 * 1024,
  maxTranscriptChars: 10_000,
  maxProviderJsonBytes: 1024 * 1024,
});

export async function readCapped(response: Response, max: number, what: string): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > max)
    throw new VoiceError(`${what} was too large.`, { status: 502, code: 'provider_response' });
  const reader = response.body?.getReader();
  if (!reader)
    throw new VoiceError(`${what} was empty.`, { status: 502, code: 'provider_response' });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max)
        throw new VoiceError(`${what} was too large.`, { status: 502, code: 'provider_response' });
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks);
}
