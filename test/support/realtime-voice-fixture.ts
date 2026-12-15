import type { CreateRealtimeDriver } from '../../server/voice/realtime/relay.ts';
import { CLIENT_INPUT_RATE, CLIENT_OUTPUT_RATE } from '../../server/voice/realtime/protocol.ts';

export const REALTIME_HEARD = 'Call the plumber about the leak.';

const LOUD_RMS = 0.01;
const SPEECH_MS = 300;
const PAUSE_MS = 600;

function rms(pcm16k: Buffer): number {
  const samples = Math.floor(pcm16k.length / 2);
  if (!samples) return 0;
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const value = pcm16k.readInt16LE(i * 2) / 32768;
    sum += value * value;
  }
  return Math.sqrt(sum / samples);
}

function tone(seconds: number): Buffer {
  const samples = Math.floor(CLIENT_OUTPUT_RATE * seconds);
  const out = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++)
    out.writeInt16LE(
      Math.round(Math.sin((2 * Math.PI * 440 * i) / CLIENT_OUTPUT_RATE) * 6000),
      i * 2,
    );
  return out;
}

export const fakeRealtimeDriver: CreateRealtimeDriver = (resolved, config, callbacks, runTurn) => {
  const turn = new AbortController();
  let speechMs = 0;
  let quietMs = 0;
  let busy = false;
  const answer = async () => {
    busy = true;
    callbacks.onUserTranscript(REALTIME_HEARD, true);
    callbacks.onPhase('thinking');
    try {
      const reply = await runTurn(REALTIME_HEARD, () => {}, turn.signal);
      if (turn.signal.aborted) return;
      callbacks.onAssistantTranscript(reply, true);
      callbacks.onPhase('speaking');
      callbacks.onAudioOut(tone(0.6));
      callbacks.onAudioDone();
      callbacks.onPhase('listening');
    } catch (error) {
      if (!turn.signal.aborted)
        callbacks.onError(error instanceof Error ? error.message : String(error));
    } finally {
      busy = false;
    }
  };
  return {
    connect: async () => {
      callbacks.onReady({
        engine: resolved.engine,
        model: config.model,
        voice: config.voice,
        inputSampleRate: CLIENT_INPUT_RATE,
        outputSampleRate: CLIENT_OUTPUT_RATE,
      });
      callbacks.onPhase('listening');
    },
    sendAudio: (pcm16k) => {
      if (busy) return;
      const ms = (pcm16k.length / 2 / CLIENT_INPUT_RATE) * 1000;
      if (rms(pcm16k) > LOUD_RMS) {
        speechMs += ms;
        quietMs = 0;
        return;
      }
      if (speechMs < SPEECH_MS) return;
      quietMs += ms;
      if (quietMs < PAUSE_MS) return;
      speechMs = 0;
      quietMs = 0;
      void answer();
    },
    commit: () => {},
    bargeIn: () => {},
    close: () => turn.abort(),
  };
};
