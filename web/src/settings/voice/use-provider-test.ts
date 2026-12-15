import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/data';
import { useWorkspace } from '@/workspace-context';
import {
  player,
  Recorder,
  RecorderError,
  type Recording,
  fetchSpeech,
  transcribeWith,
  savedBrowserVoice,
  type VoiceProvider,
} from '@/voice';

export const TEST_PHRASE = 'This is how I will read your replies.';
export const TEST_CLIP_MS = 8000;
export type TestResult = { ok: boolean; message: string };
export type TestPhase = 'idle' | 'working' | 'recording';

export function useProviderTest(provider: VoiceProvider) {
  const { state, chatId } = useWorkspace();
  const context = state.attention?.context ?? null;
  const [phase, setPhase] = useState<TestPhase>('idle');
  const [result, setResult] = useState<TestResult | null>(null);
  const busy = useRef(false);
  const run = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const recorder = useRef<Recorder | null>(null);
  const open = useRef(false);

  const reset = useCallback(() => {
    run.current++;
    abort.current?.abort();
    abort.current = null;
    recorder.current?.cancel();
    recorder.current = null;
    busy.current = false;
    open.current = false;
  }, []);
  useEffect(() => {
    setPhase('idle');
    setResult(null);
    return reset;
  }, [provider.id, reset]);

  const finish = useCallback((mine: number, outcome: TestResult) => {
    if (mine !== run.current) return;
    busy.current = false;
    abort.current = null;
    recorder.current = null;
    setResult(outcome);
    setPhase('idle');
  }, []);

  const speak = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const mine = ++run.current;
    setPhase('working');
    setResult(null);
    if (provider.builtIn) {
      player.play({
        id: `voice-test:${provider.id}`,
        title: 'Test',
        text: TEST_PHRASE,
        rate: 1,
        engine: 'browser',
        voiceName: savedBrowserVoice(),
      });
      finish(mine, { ok: true, message: 'Playing with the browser voice.' });
      return;
    }
    if (!context)
      return finish(mine, { ok: false, message: 'Not ready yet. Try again in a moment.' });
    const controller = (abort.current = new AbortController());
    try {
      const blob = await fetchSpeech(TEST_PHRASE, {
        context,
        chatId,
        signal: controller.signal,
        provider: provider.id,
      });
      if (mine !== run.current) return;
      player.play({
        id: `voice-test:${provider.id}`,
        title: 'Test',
        text: TEST_PHRASE,
        rate: 1,
        engine: 'server',
        fetchAudio: async () => blob,
      });
      finish(mine, { ok: true, message: `${provider.label} answered. Playing it now.` });
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') return;
      finish(mine, { ok: false, message: errorMessage(error) });
    }
  }, [provider, context, chatId, finish]);

  const send = useCallback(
    async (mine: number, recording: Promise<Recording>) => {
      if (mine !== run.current || !open.current) return;
      open.current = false;
      setPhase('working');
      try {
        const clip = await recording;
        if (mine !== run.current) return;
        if (!context)
          return finish(mine, { ok: false, message: 'Not ready yet. Try again in a moment.' });
        const controller = (abort.current = new AbortController());
        const { text } = await transcribeWith(clip.blob, provider.id, {
          context,
          signal: controller.signal,
        });
        finish(
          mine,
          text.trim()
            ? { ok: true, message: `Heard: “${text.trim()}”` }
            : {
                ok: true,
                message: `${provider.label} answered but heard no speech. Try again closer to the microphone.`,
              },
        );
      } catch (error) {
        if (
          (error as Error)?.name === 'AbortError' ||
          (error instanceof RecorderError && error.code === 'cancelled')
        )
          return;
        finish(mine, { ok: false, message: errorMessage(error) });
      }
    },
    [provider, context, finish],
  );

  const record = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const mine = ++run.current;
    setPhase('working');
    setResult(null);
    const instance = (recorder.current = new Recorder({
      maxMs: TEST_CLIP_MS,
      onLevel: () => {},
      onLimit: (recording) => {
        void send(mine, Promise.resolve(recording));
      },
    }));
    try {
      await instance.start();
    } catch (error) {
      if (error instanceof RecorderError && error.code === 'cancelled') return;
      return finish(mine, { ok: false, message: errorMessage(error) });
    }
    if (mine !== run.current) return;
    open.current = true;
    setPhase('recording');
  }, [send, finish]);

  const stopRecording = useCallback(() => {
    const instance = recorder.current;
    if (!instance || !open.current) return;
    void send(run.current, instance.stop());
  }, [send]);

  const cancel = useCallback(() => {
    reset();
    setPhase('idle');
  }, [reset]);
  return { phase, result, context, speak, record, stopRecording, cancel };
}
