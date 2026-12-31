import type { SessionState } from './voice-session-types';

export type NoticeSettings = false | 'voice' | 'usage';
export const NOTICE_ACTION = {
  voice: 'Open Voice settings',
  usage: 'Open Usage & limits',
} satisfies Record<Exclude<NoticeSettings, false>, string>;

export type Notice = { message: string; settings: NoticeSettings };

export type LiveCallTurn = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  final: boolean;
};

export type CallOutcome = 'completed' | 'failed';

export type VoiceModeView = {
  wanted: boolean;
  outcome: CallOutcome;
  realtime: boolean;
  callStartedAt: number | null;
  toolStatus: string | null;
  liveTranscript: readonly LiveCallTurn[];
  session: SessionState;
  notice: Notice | null;
};

const MAX_LIVE_TURNS = 60;

const IDLE: SessionState = {
  phase: 'idle',
  mic: 'closed',
  heard: false,
  paused: null,
  turns: 0,
  interruptible: false,
  stopped: null,
};

class VoiceModeStore {
  private view: VoiceModeView = {
    wanted: false,
    outcome: 'completed',
    realtime: false,
    callStartedAt: null,
    toolStatus: null,
    liveTranscript: [],
    session: IDLE,
    notice: null,
  };
  private listeners = new Set<() => void>();
  private turnSeq = 0;
  levelSink: { current: ((level: number) => void) | null } = { current: null };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = (): VoiceModeView => this.view;
  private set(patch: Partial<VoiceModeView>) {
    this.view = { ...this.view, ...patch };
    for (const listener of this.listeners) listener();
  }

  request(wanted: boolean, outcome: CallOutcome = 'completed') {
    this.set({
      wanted,
      ...(this.view.wanted === wanted ? {} : { outcome }),
      ...(wanted
        ? { notice: null }
        : { realtime: false, callStartedAt: null, toolStatus: null, liveTranscript: [] }),
    });
  }
  setNotice(notice: Notice | null) {
    this.set({ notice });
  }
  setRealtime(active: boolean) {
    this.set(
      active
        ? {
            realtime: true,
            callStartedAt: this.view.callStartedAt ?? Date.now(),
          }
        : { realtime: false, callStartedAt: null, toolStatus: null, liveTranscript: [] },
    );
  }
  setToolStatus(toolStatus: string | null) {
    const clean = toolStatus?.trim() || null;
    if (this.view.toolStatus === clean) return;
    this.set({ toolStatus: clean });
  }
  pushTranscriptTurn(role: 'user' | 'assistant', rawText: string, final: boolean) {
    const text = rawText.trim();
    if (!text) return;
    const prev = this.view.liveTranscript;
    const last = prev.at(-1);
    let next: LiveCallTurn[];
    if (last && last.role === role && !last.final) {
      next = [...prev.slice(0, -1), { ...last, text, final }];
    } else if (last && last.role === role && last.final && last.text === text) {
      return;
    } else {
      next = [...prev, { id: `turn-${++this.turnSeq}`, role, text, final }];
    }
    if (next.length > MAX_LIVE_TURNS) next = next.slice(-MAX_LIVE_TURNS);
    this.set({ liveTranscript: next });
  }
  publish(session: SessionState) {
    this.set({ session });
  }
}
export const voiceMode = new VoiceModeStore();

type VoiceModeActions = {
  sendNow(): void;
  skip(): void;
  pause(): void;
  resume(): void;
  rewind(): void;
  stop(): void;
};
type VoiceModeActionsRef = { current: VoiceModeActions | null };

export const voiceModeActions: VoiceModeActionsRef = { current: null };
