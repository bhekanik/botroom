import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeAll, describe, expect, it, vi, beforeEach } from 'vitest';
import { Recorder, RecorderError, type Recording } from '@/voice/recorder';
import { preloadDictation, useDictation } from '@/voice/use-dictation';
import { voiceView } from './voice-fixture';
import { voiceKey } from '@/voice/voice-data';

const transcribe = vi.hoisted(() => vi.fn());
vi.mock('@/voice/voice-api', () => ({ transcribe, fetchSpeech: vi.fn() }));

const keys = (groq: { connected: boolean; readable: boolean }) =>
  voiceView({
    keys: { groq: { ...groq, last4: null } },
    ready: {
      stt: {
        provider: 'groq',
        ok: groq.connected && groq.readable,
        state: groq.connected ? 'ready' : 'not-set-up',
        reason: groq.connected ? null : 'Add your Groq key.',
      },
      tts: { provider: 'browser', ok: true, state: 'ready', reason: null },
      call: { provider: 'call-auto', ok: true, state: 'ready', reason: null },
    },
  });
function rig(connected = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(voiceKey, keys({ connected, readable: connected }));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  let finishRecording!: (r: Recording) => void;
  let failStop!: (e: unknown) => void;
  const fake = {
    starts: 0,
    cancels: 0,
    startError: null as unknown,
    start: vi.fn(async () => {
      fake.starts++;
      if (fake.startError) throw fake.startError;
    }),
    stop: vi.fn(
      () =>
        new Promise<Recording>((resolve, reject) => {
          finishRecording = resolve;
          failStop = reject;
        }),
    ),
    cancel: vi.fn(() => {
      fake.cancels++;
      failStop?.(new RecorderError('cancelled', 'Cancelled.'));
    }),
  };
  const insert = vi.fn();
  let options: ConstructorParameters<typeof Recorder>[0] | undefined;
  const hook = renderHook(
    (props: { draftKey: string; chatId: string | null }) =>
      useDictation({
        ...props,
        context: 'ctx',
        insert,
        createRecorder: (value) => {
          options = value;
          return fake;
        },
      }),
    { wrapper, initialProps: { draftKey: 'composer:chat-1', chatId: 'chat-1' } },
  );
  const audio = (ms = 2500) => ({
    blob: new Blob([new Uint8Array(3000)], { type: 'audio/webm' }),
    ms,
    reason: 'stopped' as const,
  });
  return {
    ...hook,
    fake,
    insert,
    fail: () =>
      options?.onError?.(new RecorderError('failed', 'The microphone stopped working. Try again.')),
    finish: (ms?: number) => finishRecording(audio(ms)),
  };
}
const tick = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

beforeAll(preloadDictation);
beforeEach(() => {
  transcribe.mockReset();
});

describe('useDictation', () => {
  it('records, transcribes and inserts the words into the draft it started in, even after moving to another chat', async () => {
    const r = rig();
    transcribe.mockResolvedValue({ text: ' hello there ', seconds: 2.5 });
    act(() => r.result.current.toggle());
    await tick();
    expect(r.result.current.phase).toBe('recording');
    r.rerender({ draftKey: 'composer:chat-2', chatId: 'chat-2' });
    act(() => r.result.current.toggle());
    await act(async () => {
      r.finish();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await tick();
    expect(transcribe).toHaveBeenCalledWith(
      expect.any(Blob),
      expect.objectContaining({ context: 'ctx', chatId: 'chat-1' }),
    );
    expect(r.insert).toHaveBeenCalledTimes(1);
    expect(r.insert).toHaveBeenCalledWith('composer:chat-1', 'hello there');
    expect(r.result.current.phase).toBe('idle');
  });

  it('leaving (unmount) releases the microphone and drops a late answer', async () => {
    const r = rig();
    let release!: (v: { text: string; seconds: number }) => void;
    transcribe.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    act(() => r.result.current.toggle());
    await tick();
    act(() => r.result.current.toggle());
    await act(async () => {
      r.finish();
      await Promise.resolve();
      await Promise.resolve();
    });
    await tick();
    r.unmount();
    expect(r.fake.cancels).toBeGreaterThan(0);
    await act(async () => {
      release({ text: 'ghost', seconds: 1 });
      await Promise.resolve();
    });
    expect(r.insert).not.toHaveBeenCalled();
  });
});
