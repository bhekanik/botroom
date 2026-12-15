import type { SilenceOptions } from './silence';

export type Phase =
  | 'idle'
  | 'listening'
  | 'transcribing'
  | 'sending'
  | 'thinking'
  | 'speaking'
  | 'paused';
export type PauseReason = 'hidden' | 'typing' | 'manual';
export type Mic = 'closed' | 'opening' | 'live';
export type StopReason = 'stopped' | 'silence-timeout' | 'error' | 'send-failed';
export type Detector = 'level' | 'speech';

export type SessionState = {
  phase: Phase;
  mic: Mic;
  heard: boolean;
  paused: PauseReason | null;
  turns: number;
  interruptible: boolean;
  stopped: { reason: StopReason; message: string | null } | null;
};
export type Effects = {
  startRecording(): void;
  finishRecording(): void;
  cancelRecording(): void;
  send(text: string): void;
  speak(text: string): void;
  pauseSpeech(): void;
  resumeSpeech(): void;
  stopSpeech(): void;
};
export type SessionOptions = {
  silence?: Partial<SilenceOptions>;
  replyGraceMs?: number;
  noRunMs?: number;
};
