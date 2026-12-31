import { useEffect, useRef, useSyncExternalStore } from 'react';
import { errorMessage } from '@/data';
import {
  startRealtimeVoiceClient,
  type RealtimePhase,
  type RealtimeVoiceHandle,
} from './realtime-voice-client';
import { voiceMode } from './voice-mode-store';
import type { SessionState } from './voice-session-types';

const IDLE_STATE: SessionState = {
  phase: 'idle',
  mic: 'closed',
  heard: false,
  paused: null,
  turns: 0,
  interruptible: false,
  stopped: null,
};

function toSessionState(
  phase: RealtimePhase | 'paused' | 'idle',
  turns: number,
  heard: boolean,
): SessionState {
  if (phase === 'idle') return IDLE_STATE;
  if (phase === 'paused') {
    return {
      phase: 'paused',
      mic: 'closed',
      heard: false,
      paused: 'manual',
      turns,
      interruptible: false,
      stopped: null,
    };
  }
  if (phase === 'connecting') {
    return {
      phase: 'listening',
      mic: 'opening',
      heard: false,
      paused: null,
      turns,
      interruptible: true,
      stopped: null,
    };
  }
  return {
    phase,
    mic: 'live',
    heard,
    paused: null,
    turns,
    interruptible: true,
    stopped: null,
  };
}

export function useRealtimeVoiceMode({ chatId }: { chatId: string | null }) {
  const wanted = useSyncExternalStore(voiceMode.subscribe, () => voiceMode.snapshot().wanted);
  const handleRef = useRef<RealtimeVoiceHandle | null>(null);
  const turnsRef = useRef(0);
  const heardRef = useRef(false);
  const pausedRef = useRef(false);

  useEffect(() => {
    if (!wanted || !chatId) {
      handleRef.current?.stop();
      handleRef.current = null;
      turnsRef.current = 0;
      heardRef.current = false;
      pausedRef.current = false;
      voiceMode.setRealtime(false);
      voiceMode.publish(IDLE_STATE);
      return;
    }

    let cancelled = false;
    voiceMode.setRealtime(true);
    voiceMode.publish(toSessionState('connecting', 0, false));

    void startRealtimeVoiceClient(chatId, {
      onPhase: (phase) => {
        if (cancelled || pausedRef.current) return;
        if (phase === 'listening') heardRef.current = false;
        voiceMode.publish(toSessionState(phase, turnsRef.current, heardRef.current));
      },
      onReady: () => {
        if (cancelled || pausedRef.current) return;
        voiceMode.publish(toSessionState('listening', turnsRef.current, false));
      },
      onLevel: (level) => {
        if (!cancelled) voiceMode.levelSink.current?.(level);
      },
      onUserTranscript: (text, final) => {
        if (cancelled) return;
        heardRef.current = true;
        voiceMode.pushTranscriptTurn('user', text, final);
        if (final) turnsRef.current += 1;
        if (!pausedRef.current) {
          voiceMode.publish(toSessionState('listening', turnsRef.current, true));
        }
      },
      onAssistantTranscript: (text, final) => {
        if (cancelled) return;
        voiceMode.pushTranscriptTurn('assistant', text, final);
      },
      onToolStatus: (label) => {
        if (cancelled) return;
        voiceMode.setToolStatus(label);
      },
      onError: (message, fatal) => {
        if (cancelled) return;
        const needsVoiceSettings = /key|configured|settings/i.test(message);
        voiceMode.setNotice({ message, settings: needsVoiceSettings ? 'voice' : false });
        if (fatal) {
          voiceMode.request(false, 'failed');
        }
      },
      onClosed: () => {
        if (cancelled) return;
        handleRef.current = null;
        voiceMode.setRealtime(false);
        voiceMode.publish(IDLE_STATE);
        if (voiceMode.snapshot().wanted) voiceMode.request(false);
      },
    })
      .then((handle) => {
        if (cancelled) {
          handle.stop();
          return;
        }
        handleRef.current = handle;
      })
      .catch((error) => {
        if (cancelled) return;
        voiceMode.setNotice({ message: errorMessage(error), settings: false });
        voiceMode.setRealtime(false);
        voiceMode.publish(IDLE_STATE);
        voiceMode.request(false, 'failed');
      });

    return () => {
      cancelled = true;
      handleRef.current?.stop();
      handleRef.current = null;
      voiceMode.setRealtime(false);
      voiceMode.publish(IDLE_STATE);
    };
  }, [wanted, chatId]);

  useEffect(() => {
    if (!wanted) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      handleRef.current?.stop();
      handleRef.current = null;
      voiceMode.request(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [wanted]);

  return {
    sendNow: () => handleRef.current?.commit(),
    skip: () => handleRef.current?.bargeIn(),
    pause: () => {
      pausedRef.current = true;
      handleRef.current?.setMuted(true);
      voiceMode.publish(toSessionState('paused', turnsRef.current, false));
    },
    resume: () => {
      pausedRef.current = false;
      handleRef.current?.setMuted(false);
      voiceMode.publish(toSessionState('listening', turnsRef.current, false));
    },
    rewind: () => {},
    stop: () => {
      handleRef.current?.stop();
      handleRef.current = null;
      voiceMode.request(false);
    },
  };
}
