export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused';
export type PlayerChrome = 'bar' | 'none';
export type PlayerState = {
  status: PlayerStatus;
  id: string | null;
  botId: string | null;
  chrome: PlayerChrome;
  title: string;
  chunk: number;
  chunks: number;
  rate: number;
  position: number;
  duration: number;
  resumedFrom: number | null;
  preparing: boolean;
  buffering: boolean;
  adapted: boolean;
  error: string | null;
};
export type PlayRequest = {
  id: string;
  botId?: string | null;
  chrome?: PlayerChrome;
  title: string;
  text: string;
  engine: 'browser' | 'server';
  voiceName?: string | null;
  rate: number;
  startAt?: number;
  fromStart?: boolean;
  preserveBookmark?: boolean;
  prepare?: (signal: AbortSignal) => Promise<{ text: string; adapted?: boolean } | null>;
  fetchAudio?: (text: string, signal: AbortSignal) => Promise<Blob>;
};

export type UtteranceLike = {
  text: string;
  rate: number;
  voice: unknown;
  lang: string;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
};
export type SynthLike = {
  speak(utterance: UtteranceLike): void;
  cancel(): void;
  pause(): void;
  resume(): void;
  paused?: boolean;
  speaking?: boolean;
  getVoices(): { name: string; lang: string; default?: boolean }[];
};
export type AudioLike = {
  src: string;
  playbackRate: number;
  preservesPitch?: boolean;
  currentTime?: number;
  duration?: number;
  paused?: boolean;
  ended?: boolean;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  onpause?: (() => void) | null;
  onplay?: (() => void) | null;
  ontimeupdate?: (() => void) | null;
  onloadedmetadata?: (() => void) | null;
  play(): Promise<void>;
  pause(): void;
};
export type AudioOutcome = 'ended' | 'error' | 'jump';

export type PlayerEnv = {
  synth?: SynthLike;
  Utterance?: new (text: string) => UtteranceLike;
  createAudio?: () => AudioLike;
  withAudioUrl?: (
    blob: Blob,
    play: (url: string) => Promise<AudioOutcome>,
  ) => Promise<AudioOutcome>;
  lang?: () => string;
};

let sharedBrowserAudio: HTMLAudioElement | null = null;

function browserAudio(): AudioLike {
  if (!sharedBrowserAudio) {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.setAttribute('playsinline', '');
    sharedBrowserAudio = audio;
  }
  return sharedBrowserAudio as unknown as AudioLike;
}

export function browserPlayerEnv(): PlayerEnv {
  return {
    ...(typeof window !== 'undefined' && 'speechSynthesis' in window
      ? {
          synth: window.speechSynthesis as unknown as SynthLike,
          Utterance: window.SpeechSynthesisUtterance as unknown as PlayerEnv['Utterance'],
        }
      : {}),
    createAudio: browserAudio,
    withAudioUrl: async (blob, play) => {
      const url = URL.createObjectURL(blob);
      try {
        return await play(url);
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    lang: () => document.documentElement.lang || navigator.language || 'en',
  };
}

export class BrowserVoiceFallback extends Error {
  constructor(readonly reason: string | null) {
    super(reason ?? 'The browser voice reads this instead.');
    this.name = 'BrowserVoiceFallback';
  }
}

export type PlayerEvent = 'play' | 'stop' | 'pause' | 'resume' | 'resumeWait' | 'started' | 'held';
export const PLAYER_TRANSITIONS: Record<
  PlayerEvent,
  Partial<Record<PlayerStatus, PlayerStatus>>
> = {
  play: { idle: 'loading', loading: 'loading', playing: 'loading', paused: 'loading' },
  stop: { idle: 'idle', loading: 'idle', playing: 'idle', paused: 'idle' },
  pause: { loading: 'paused', playing: 'paused' },
  resume: { paused: 'playing' },
  resumeWait: { paused: 'loading' },
  started: { loading: 'playing', playing: 'playing', paused: 'playing' },
  held: { loading: 'paused', playing: 'paused', paused: 'paused' },
};
export function nextPlayerStatus(status: PlayerStatus, event: PlayerEvent): PlayerStatus | null {
  return PLAYER_TRANSITIONS[event][status] ?? null;
}

export const CLEARED = {
  id: null,
  botId: null,
  chrome: 'bar' as PlayerChrome,
  title: '',
  chunk: 0,
  chunks: 0,
  rate: 1,
  position: 0,
  duration: 0,
  resumedFrom: null,
  preparing: false,
  buffering: false,
  adapted: false,
  error: null,
};
export const IDLE: PlayerState = { status: 'idle', ...CLEARED };
export const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export function pickVoice<V extends { name: string; lang: string; default?: boolean }>(
  voices: V[],
  chosen: string | null | undefined,
  lang: string,
): V | null {
  const named = chosen ? voices.find((v) => v.name === chosen) : undefined;
  if (named) return named;
  const prefix = lang.slice(0, 2).toLowerCase();
  const matching = voices.filter((v) => v.lang.toLowerCase().startsWith(prefix));
  const pool = matching.length ? matching : voices;
  return (
    pool.find((v) => /natural|premium|enhanced/i.test(v.name)) ??
    pool.find((v) => /google|samantha|daniel/i.test(v.name)) ??
    pool.find((v) => v.default) ??
    pool[0] ??
    null
  );
}
