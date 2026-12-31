import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage, drafts } from '@/data';
import type { Row } from '@/transcript';
import { useWorkspace } from '@/workspace-context';
import { composerBridge } from './composer-bridge';
import { nextSpeech, runText, stableMarkdownPrefix } from './reply-feed';
import { SpeechDetector } from './speech-detector';
import { needsServerPreparation, speakableText } from './speech-text';
import { player } from './player';
import { Recorder, RecorderError, type Recording } from './recorder';
import { useReadAloud } from './use-read-aloud';
import { VoiceSession } from './voice-session';
import { voiceMode, type NoticeSettings } from './voice-mode-store';
import { prepareSpeech, transcribe } from './voice-api';
import { dictationProblem, voiceKey, voiceQuery } from './voice-data';

const MIN_MS = 600;
const MAX_UTTERANCE_MS = 120_000;
const ACK_DELAY_MS = 2500;
const FALLBACK_ACKS = ['On it.', 'Right.', 'Looking.', 'One moment.'] as const;
const botRows = (rows: Row[]) =>
  rows.filter((row): row is Extract<Row, { kind: 'bot' }> => row.kind === 'bot');

export function useVoiceMode({
  rows,
  chatId,
  botName,
  busy,
  draftKey,
  acknowledgement = null,
}: {
  rows: Row[];
  chatId: string | null;
  botName: string;
  busy: boolean;
  draftKey: string;
  acknowledgement?: string | null;
}) {
  const { state } = useWorkspace();
  const client = useQueryClient();
  const { read } = useReadAloud();
  const wanted = useSyncExternalStore(voiceMode.subscribe, () => voiceMode.snapshot().wanted);
  useSyncExternalStore(drafts.subscribe, drafts.snapshot);
  const typing = drafts.get(draftKey).trim() !== '';
  const context = state.attention?.context ?? null;

  const latest = useRef({ rows, chatId, botName, busy, draftKey, context, read });
  useEffect(() => {
    latest.current = { rows, chatId, botName, busy, draftKey, context, read };
  });
  const turn = useRef(0);
  const replyTurn = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const baseline = useRef<Set<string>>(new Set());
  const baselineNewest = useRef<string | null>(null);
  const hostSpeech = useRef(false);
  const said = useRef(0);
  const rawSaid = useRef(0);
  const speakQueue = useRef<Promise<void> | null>(null);
  const prepareAbort = useRef<AbortController | null>(null);
  const acknowledged = useRef(false);
  const lastAckIndex = useRef(-1);
  const ackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const utterances = useRef(0);
  const recorder = useRef<Recorder | null>(null);
  const limitRecording = useRef<Promise<Recording> | null>(null);
  const session = useRef<VoiceSession | null>(null);
  const now = () => performance.now();
  const detector = useRef<SpeechDetector | null>(null);
  const speechDetector = () =>
    (detector.current ??= new SpeechDetector((probability, at) => {
      if (session.current?.detecting === 'speech') session.current.level(probability, at);
    }));

  if (!session.current) {
    const bySpeech = (action: () => void) => {
      hostSpeech.current = true;
      try {
        action();
      } finally {
        hostSpeech.current = false;
      }
    };
    const settle = (error: unknown, mine: number) => {
      if (
        mine !== turn.current ||
        (error as Error)?.name === 'AbortError' ||
        (error instanceof RecorderError && error.code === 'cancelled')
      )
        return;
      if (error instanceof ApiError && error.code === 'too_short') {
        session.current!.transcribed(null);
        return;
      }
      const code = error instanceof ApiError ? error.code : undefined;
      const target: NoticeSettings =
        code === 'cap_reached'
          ? 'usage'
          : code && ['missing_key', 'bad_key', 'no_credit'].includes(code)
            ? 'voice'
            : false;
      voiceMode.setNotice({ message: errorMessage(error), settings: target });
      session.current!.failed(errorMessage(error));
    };
    session.current = new VoiceSession({
      startRecording() {
        const mine = ++turn.current;
        recorder.current ??= new Recorder({
          maxMs: MAX_UTTERANCE_MS,
          onLevel: (level) => {
            voiceMode.levelSink.current?.(level);
            if (session.current?.detecting === 'level') session.current.level(level, now());
          },
          onStream: (stream) => detector.current?.follow(stream),
          onLimit: (recording) => {
            const mine = turn.current;
            return recording.then(
              () => {
                const current = session.current;
                if (
                  mine !== turn.current ||
                  current?.snapshot().phase !== 'listening' ||
                  current.snapshot().mic !== 'live'
                )
                  return;
                limitRecording.current = recording;
                current.utteranceLimit();
              },
              (error) => settle(error, mine),
            );
          },
          onError: (error) => settle(error, turn.current),
        });
        recorder.current
          .start()
          .then(() => speechDetector().hearing())
          .then(
            (hearing) => {
              if (mine === turn.current) session.current!.micOpened(hearing ? 'speech' : 'level');
            },
            (error) => settle(error, mine),
          );
      },
      finishRecording() {
        const mine = turn.current;
        void (async () => {
          const pending = limitRecording.current ?? recorder.current!.stop();
          limitRecording.current = null;
          const recording = await pending;
          if (mine !== turn.current) return;
          if (recording.ms < MIN_MS) {
            session.current!.transcribed(null);
            return;
          }
          const where = latest.current;
          if (!where.context) throw new Error('Not ready yet. Try again in a moment.');
          const controller = (abort.current = new AbortController());
          const { text } = await transcribe(recording.blob, {
            context: where.context,
            chatId: where.chatId,
            signal: controller.signal,
          });
          if (mine !== turn.current) return;
          void client.invalidateQueries({ queryKey: voiceKey });
          session.current!.transcribed(text);
        })().catch((error) => settle(error, mine));
      },
      cancelRecording() {
        turn.current++;
        replyTurn.current++;
        limitRecording.current = null;
        abort.current?.abort();
        abort.current = null;
        recorder.current?.cancel();
      },
      send(text) {
        const mine = turn.current;
        const myReply = ++replyTurn.current;
        const before = botRows(latest.current.rows);
        baseline.current = new Set(before.map((row) => row.key));
        baselineNewest.current = before.at(-1)?.key ?? null;
        const initialText = runText(latest.current.rows, baselineNewest.current, baseline.current);
        said.current = speakableText(initialText).length;
        rawSaid.current = initialText.length;
        prepareAbort.current?.abort();
        prepareAbort.current = null;
        speakQueue.current = null;
        acknowledged.current = false;
        if (ackTimer.current) {
          clearTimeout(ackTimer.current);
          ackTimer.current = null;
        }
        void composerBridge.send(text).then((ok) => {
          if (mine !== turn.current) return;
          if (!ok) {
            const key = latest.current.draftKey,
              kept = drafts.get(key);
            drafts.set(key, kept ? `${kept} ${text}` : text);
          }
          session.current!.sent(ok, now());
          if (ok) {
            ackTimer.current = setTimeout(() => {
              ackTimer.current = null;
              const current = session.current;
              if (
                myReply !== replyTurn.current ||
                !current ||
                acknowledged.current ||
                !current.awaitingReply ||
                current.snapshot().phase !== 'thinking'
              )
                return;
              const nextIdx = (lastAckIndex.current + 1) % FALLBACK_ACKS.length;
              lastAckIndex.current = nextIdx;
              acknowledged.current = true;
              current.say(FALLBACK_ACKS[nextIdx]!);
            }, ACK_DELAY_MS);
          }
        });
      },
      speak(text) {
        const { chatId: chat, botName: name, read: speak } = latest.current;
        bySpeech(() =>
          speak(`voice:${chat}:${++utterances.current}`, name, text, {
            alreadyPrepared: true,
            preserveBookmark: false,
            chrome: 'none',
          }),
        );
        const snapshot = player.snapshot();
        if (snapshot.status === 'idle') {
          if (snapshot.error)
            voiceMode.setNotice({
              message: snapshot.error,
              settings: /Settings/.test(snapshot.error) ? 'voice' : false,
            });
          session.current!.speechEnded();
        }
      },
      pauseSpeech() {
        bySpeech(() => player.pause());
      },
      resumeSpeech() {
        bySpeech(() => player.resume());
      },
      stopSpeech() {
        bySpeech(() => player.stop());
      },
    });
  }

  useEffect(() => {
    const current = session.current!;
    const unsubscribe = current.subscribe(() => {
      const snapshot = current.snapshot();
      voiceMode.publish(snapshot);
      if (snapshot.phase === 'idle' && voiceMode.snapshot().wanted) {
        const reason = snapshot.stopped?.reason;
        voiceMode.request(
          false,
          reason === 'error' || reason === 'send-failed' ? 'failed' : 'completed',
        );
        if (snapshot.stopped?.message && !voiceMode.snapshot().notice)
          voiceMode.setNotice({ message: snapshot.stopped.message, settings: false });
      }
    });
    return () => {
      current.stop();
      unsubscribe();
    };
  }, [chatId]);

  useEffect(() => {
    const current = session.current!;
    if (!wanted) {
      current.stop();
      return;
    }
    if (current.active) return;
    let cancelled = false;
    void (async () => {
      const settings = await client.fetchQuery(voiceQuery).catch(() => undefined);
      if (cancelled) return;
      const problem = dictationProblem(settings, 'Voice mode');
      if (problem) {
        voiceMode.setNotice({ message: problem, settings: 'voice' });
        voiceMode.request(false, 'failed');
        return;
      }
      if (settings?.cap?.state === 'reached') {
        voiceMode.setNotice({
          message:
            'Your monthly speech limit is reached, so Botroom can’t transcribe. Raise it in Settings → Usage & limits.',
          settings: 'usage',
        });
        voiceMode.request(false, 'failed');
        return;
      }
      voiceMode.setNotice(null);
      void speechDetector().load();
      current.setHidden(document.visibilityState === 'hidden');
      current.setTyping(drafts.get(latest.current.draftKey).trim() !== '');
      current.setBusy(latest.current.busy, now());
      current.start();
    })();
    return () => {
      cancelled = true;
    };
  }, [wanted, client]);

  useEffect(() => {
    session.current!.setBusy(busy, now());
  }, [busy]);
  useEffect(() => {
    session.current!.setTyping(typing);
  }, [typing]);
  useEffect(() => {
    const onVisible = () => session.current!.setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  useEffect(() => {
    const current = session.current!;
    if (!current.awaitingReply) return;
    const text = runText(rows, baselineNewest.current, baseline.current);
    if (!text) {
      if (acknowledgement && !acknowledged.current) {
        if (ackTimer.current) {
          clearTimeout(ackTimer.current);
          ackTimer.current = null;
        }
        acknowledged.current = true;
        current.say(acknowledgement);
      }
      return;
    }
    const stable = stableMarkdownPrefix(text, !busy);
    const next = nextSpeech(said.current, text, !busy);
    said.current = next.said;
    const rawDelta = stable.slice(Math.min(rawSaid.current, stable.length));
    rawSaid.current = stable.length;
    if (next.speak) {
      if (ackTimer.current) {
        clearTimeout(ackTimer.current);
        ackTimer.current = null;
      }
      acknowledged.current = true;
      const where = latest.current;
      const myReply = replyTurn.current;
      if (where.context && needsServerPreparation(rawDelta)) {
        const fallback = next.speak;
        const controller = new AbortController();
        prepareAbort.current = controller;
        speakQueue.current = (speakQueue.current ?? Promise.resolve()).then(async () => {
          let spoken = fallback;
          try {
            const prepared = await prepareSpeech(rawDelta, {
              context: where.context!,
              chatId: where.chatId,
              mode: 'block',
              signal: controller.signal,
            });
            if (prepared.text.trim()) spoken = prepared.text.trim();
          } catch {}
          if (myReply !== replyTurn.current || !current.awaitingReply) return;
          current.say(spoken);
        });
      } else {
        const spoken = next.speak;
        speakQueue.current = (speakQueue.current ?? Promise.resolve()).then(() => {
          if (myReply !== replyTurn.current || !current.awaitingReply) return;
          current.say(spoken);
        });
      }
    }
  }, [rows, busy, acknowledgement]);

  useEffect(
    () =>
      player.subscribe(() => {
        if (
          hostSpeech.current ||
          player.snapshot().status !== 'idle' ||
          session.current!.snapshot().phase !== 'speaking'
        )
          return;
        const { error } = player.snapshot();
        if (error)
          voiceMode.setNotice({
            message: error,
            settings: /Settings/.test(error) ? 'voice' : false,
          });
        session.current!.speechEnded();
      }),
    [],
  );

  useEffect(() => {
    if (!wanted) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && session.current!.active) {
        event.preventDefault();
        event.stopPropagation();
        session.current!.stop();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [wanted]);
  useEffect(() => {
    const timer = setInterval(() => session.current!.tick(now()), 250);
    return () => clearInterval(timer);
  }, []);
  useEffect(
    () => () => {
      if (ackTimer.current) {
        clearTimeout(ackTimer.current);
        ackTimer.current = null;
      }
      turn.current++;
      replyTurn.current++;
      abort.current?.abort();
      prepareAbort.current?.abort();
      recorder.current?.cancel();
      detector.current?.close();
      detector.current = null;
    },
    [],
  );

  return {
    sendNow: () => session.current!.sendNow(),
    skip: () => session.current!.skip(),
    pause: () => session.current!.pauseManual(),
    resume: () => session.current!.resumeManual(),
    rewind: () => player.seekBy(-15),
    stop: () => session.current!.stop(),
  };
}
