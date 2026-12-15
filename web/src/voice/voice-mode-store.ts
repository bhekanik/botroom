import type { SessionState } from './voice-session-types';

export type NoticeSettings = false | 'voice' | 'usage';
export const NOTICE_ACTION = {
  voice: 'Open Voice settings',
  usage: 'Open Usage & limits',
} satisfies Record<Exclude<NoticeSettings, false>, string>;

export type Notice = { message: string; settings: NoticeSettings };
export type VoiceModeView = { wanted: boolean; session: SessionState; notice: Notice | null };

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
  private view: VoiceModeView = { wanted: false, session: IDLE, notice: null };
  private listeners = new Set<() => void>();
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

  request(wanted: boolean) {
    this.set({ wanted, ...(wanted ? { notice: null } : {}) });
  }
  setNotice(notice: Notice | null) {
    this.set({ notice });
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
