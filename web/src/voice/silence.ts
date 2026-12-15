export type SilenceOptions = {
  speechLevel: number;
  quietLevel: number;
  silenceMs: number;
  minSpeechMs: number;
  noSpeechMs: number;
};
const SILENCE_DEFAULTS: SilenceOptions = {
  speechLevel: 0.12,
  quietLevel: 0.07,
  silenceMs: 1400,
  minSpeechMs: 250,
  noSpeechMs: 30_000,
};

export type SilenceEvent = 'silence' | 'nothing' | null;

export type SilenceState = {
  began: number | null;
  speechSince: number | null;
  quietSince: number | null;
  heard: boolean;
};
const SILENCE_START: SilenceState = {
  began: null,
  speechSince: null,
  quietSince: null,
  heard: false,
};

export function silenceStep(
  state: SilenceState,
  level: number,
  now: number,
  options: SilenceOptions,
): { state: SilenceState; event: SilenceEvent } {
  const { speechLevel, quietLevel, silenceMs, minSpeechMs, noSpeechMs } = options;
  const began = state.began ?? now;
  if (level >= speechLevel) {
    const speechSince = state.speechSince ?? now;
    return {
      state: {
        began,
        speechSince,
        quietSince: null,
        heard: state.heard || now - speechSince >= minSpeechMs,
      },
      event: null,
    };
  }
  const speechSince = state.heard ? state.speechSince : null;
  let quietSince = state.quietSince;
  if (level < quietLevel && state.heard) {
    quietSince ??= now;
    if (now - quietSince >= silenceMs)
      return { state: { began, speechSince, quietSince, heard: true }, event: 'silence' };
  }
  return {
    state: { began, speechSince, quietSince, heard: state.heard },
    event: !state.heard && now - began >= noSpeechMs ? 'nothing' : null,
  };
}

export class SilenceDetector {
  private state: SilenceState = SILENCE_START;
  private readonly options: SilenceOptions;
  constructor(options: Partial<SilenceOptions> = {}) {
    this.options = { ...SILENCE_DEFAULTS, ...options };
  }

  get heard(): boolean {
    return this.state.heard;
  }

  reset() {
    this.state = SILENCE_START;
  }

  push(level: number, now: number): SilenceEvent {
    const step = silenceStep(this.state, level, now, this.options);
    this.state = step.state;
    return step.event;
  }
}
