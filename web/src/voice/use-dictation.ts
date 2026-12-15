import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage } from '@/data';
import type { Recorder, Recording } from './recorder';
import type {
  DictationEffect,
  DictationEvent,
  DictationPhase,
  DictationSnapshot,
} from './dictation.machine';
import { transcribe } from './voice-api';
import { DEFAULT_MAX_RECORDING_SECONDS, dictationProblem, voiceQuery } from './voice-data';
import type { NoticeSettings } from './voice-mode-store';

export type Phase = DictationPhase;
export type Notice = { message: string; settings: NoticeSettings };

export type Dictation = {
  phase: Phase;
  active: boolean;
  seconds: number;
  notice: Notice | null;
  maxSeconds: number;
  toggle: () => void;
  cancel: () => void;
  dismiss: () => void;
  levelSink: { current: ((level: number) => void) | null };
};

type Payload = {
  recording?: Promise<Recording>;
  clip?: Recording;
  text?: string;
  error?: unknown;
  problem?: string;
  limit?: number;
};

type Engine = typeof import('./dictation.machine') & typeof import('./recorder');
let engine: Engine | null = null;
let loading: Promise<Engine> | null = null;
const loadEngine = () =>
  (loading ??= Promise.all([import('./dictation.machine'), import('./recorder')]).then(
    ([machine, recorder]) => (engine = { ...machine, ...recorder }),
    (error: unknown) => {
      loading = null;
      throw error;
    },
  ));
export const preloadDictation = () =>
  loadEngine().then(
    () => undefined,
    () => undefined,
  );

export function useDictation({
  draftKey,
  chatId,
  context,
  insert,
  createRecorder,
}: {
  draftKey: string;
  chatId: string | null;
  context: string | null;
  insert: (draftKey: string, words: string) => void;
  createRecorder?: (
    options: ConstructorParameters<typeof Recorder>[0],
  ) => Pick<Recorder, 'start' | 'stop' | 'cancel'>;
}): Dictation {
  const client = useQueryClient();
  const [maxSeconds, setMaxSeconds] = useState(DEFAULT_MAX_RECORDING_SECONDS);
  const [phase, setPhase] = useState<Phase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const levelSink = useRef<((level: number) => void) | null>(null);
  const recorder = useRef<Pick<Recorder, 'start' | 'stop' | 'cancel'> | null>(null);
  const model = useRef<DictationSnapshot | null>(null);
  const waiting = useRef<symbol | null>(null);
  const abort = useRef<AbortController | null>(null);
  const latest = useRef({ insert, maxSeconds, createRecorder });
  useEffect(() => {
    latest.current = { insert, maxSeconds, createRecorder };
  });

  const send = useCallback(
    (event: DictationEvent, payload: Payload = {}) => {
      const loaded = engine;
      if (!loaded) return;
      const isQuiet = (error: unknown) =>
        (error as Error)?.name === 'AbortError' ||
        (error instanceof loaded.RecorderError && error.code === 'cancelled');
      const decision = loaded.decideDictation(
        (model.current ??= loaded.initialDictationSnapshot()),
        event,
      );
      model.current = decision.snapshot;
      const next = loaded.dictationPhase(decision.snapshot);
      setPhase((previous) => (previous === next ? previous : next));
      if (decision.disposition !== 'applied') return;
      const mine = decision.snapshot.context.run;
      const failure = (error: unknown) => {
        const target: NoticeSettings =
          error instanceof ApiError && error.code === 'cap_reached'
            ? 'usage'
            : error instanceof ApiError &&
                (error.code === 'missing_key' || error.code === 'bad_key')
              ? 'voice'
              : false;
        setNotice({ message: errorMessage(error), settings: target });
      };
      const awaitClip = async (recording: Promise<Recording>) => {
        try {
          const clip = await recording;
          send({ type: 'clip', run: mine, ms: clip.ms }, { clip });
        } catch (error) {
          send({ type: 'failed', run: mine, quiet: isQuiet(error) }, { error });
        }
      };
      const perform: Record<DictationEffect, () => void> = {
        begin: () => {
          setNotice(null);
          setSeconds(0);
        },
        loadSettings: () => {
          void (async () => {
            const settings = await client.fetchQuery(voiceQuery).catch(() => undefined);
            const problem = dictationProblem(settings, 'Dictation');
            if (problem) send({ type: 'blocked', run: mine }, { problem });
            else
              send(
                { type: 'ready', run: mine },
                { limit: settings?.limits.maxRecordingSeconds ?? DEFAULT_MAX_RECORDING_SECONDS },
              );
          })();
        },
        problem: () => setNotice({ message: payload.problem!, settings: 'voice' }),
        startRecorder: () => {
          const limit = payload.limit!;
          latest.current.maxSeconds = limit;
          setMaxSeconds(limit);
          recorder.current ??= (
            latest.current.createRecorder ?? ((options) => new loaded.Recorder(options))
          )({
            maxMs: limit * 1000,
            onLevel: (level) => levelSink.current?.(level),
            onLimit: (recording) => {
              send({ type: 'limit' }, { recording });
            },
            onError: (error) => {
              send({ type: 'error' }, { error });
            },
          });
          void recorder.current.start().then(
            () => send({ type: 'started', run: mine }),
            (error) =>
              send(
                {
                  type: 'startFailed',
                  run: mine,
                  quiet: error instanceof loaded.RecorderError && error.code === 'cancelled',
                },
                { error },
              ),
          );
        },
        stopRecorder: () => {
          void awaitClip(recorder.current!.stop());
        },
        awaitClip: () => {
          void awaitClip(payload.recording ?? Promise.reject(payload.error));
        },
        tooShort: () =>
          setNotice({
            message: 'That was too short to hear. Tap the mic, speak, then tap again.',
            settings: false,
          }),
        notReady: () =>
          setNotice({ message: 'Not ready yet. Try again in a moment.', settings: false }),
        transcribe: () => {
          void (async () => {
            const where = model.current!.context.target!,
              controller = (abort.current = new AbortController());
            try {
              const { text } = await transcribe(payload.clip!.blob, {
                context: where.context!,
                chatId: where.chatId,
                signal: controller.signal,
              });
              send({ type: 'transcribed', run: mine, empty: !text.trim() }, { text: text.trim() });
            } catch (error) {
              send({ type: 'failed', run: mine, quiet: isQuiet(error) }, { error });
            } finally {
              if (mine === model.current!.context.run) abort.current = null;
            }
          })();
        },
        insert: () => latest.current.insert(model.current!.context.target!.draftKey, payload.text!),
        noSpeech: () =>
          setNotice({
            message: 'Didn’t catch anything. Try again closer to the microphone.',
            settings: false,
          }),
        showError: () => failure(payload.error),
        cancelRecorder: () => recorder.current?.cancel(),
        abortTranscription: () => {
          abort.current?.abort();
          abort.current = null;
        },
        resetDisplay: () => setSeconds(0),
      };
      for (const effect of decision.effects) perform[effect]();
    },
    [client],
  );

  const toggle = useCallback(() => {
    const tap = () => send({ type: 'tap', target: { draftKey, chatId, context } });
    if (engine) {
      tap();
      return;
    }
    if (waiting.current) return;
    const mine = (waiting.current = Symbol('dictation'));
    setNotice(null);
    setPhase('starting');
    void loadEngine().then(
      () => {
        if (waiting.current !== mine) return;
        waiting.current = null;
        tap();
      },
      () => {
        if (waiting.current !== mine) return;
        waiting.current = null;
        setPhase('idle');
        setNotice({
          message: 'Dictation didn’t load. Check your connection, then tap the mic again.',
          settings: false,
        });
      },
    );
  }, [send, draftKey, chatId, context]);
  const reset = useCallback(() => {
    waiting.current = null;
    if (engine) send({ type: 'cancel' });
    else setPhase('idle');
  }, [send]);
  const cancel = useCallback(() => {
    reset();
    setNotice(null);
  }, [reset]);

  useEffect(() => {
    if (phase === 'idle') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [phase, cancel]);

  useEffect(() => {
    if (phase !== 'recording') return;
    const began = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - began) / 1000)), 250);
    return () => clearInterval(timer);
  }, [phase]);

  useEffect(() => reset, [reset]);

  return {
    phase,
    active: phase !== 'idle',
    seconds,
    notice,
    maxSeconds,
    toggle,
    cancel,
    dismiss: () => setNotice(null),
    levelSink,
  };
}
