import { BargeIn } from './barge-in';
import { SilenceDetector, type SilenceOptions } from './silence';
import type {
  Detector,
  Effects,
  PauseReason,
  Phase,
  SessionOptions,
  SessionState,
  StopReason,
} from './voice-session-types';

export type SessionEvent =
  | 'start'
  | 'listen'
  | 'hear'
  | 'interrupt'
  | 'finishUtterance'
  | 'send'
  | 'sent'
  | 'back'
  | 'speak'
  | 'wait'
  | 'block'
  | 'resumeSpeech'
  | 'stop';
export const SESSION_TRANSITIONS: Record<SessionEvent, Partial<Record<Phase, readonly Phase[]>>> = {
  start: { idle: ['listening'] },
  listen: {
    listening: ['listening', 'paused'],
    transcribing: ['listening', 'paused'],
    thinking: ['listening', 'paused'],
    paused: ['listening', 'paused'],
  },
  hear: { thinking: ['listening'] },
  interrupt: { speaking: ['listening'] },
  finishUtterance: { listening: ['transcribing'] },
  send: { transcribing: ['sending'] },
  sent: { sending: ['thinking'] },
  back: { transcribing: ['thinking'], listening: ['thinking'], paused: ['thinking'] },
  speak: { thinking: ['speaking'] },
  wait: { speaking: ['thinking'] },
  block: { listening: ['paused'], speaking: ['paused'] },
  resumeSpeech: { paused: ['speaking'] },
  stop: {
    listening: ['idle'],
    transcribing: ['idle'],
    sending: ['idle'],
    thinking: ['idle'],
    speaking: ['idle'],
    paused: ['idle'],
  },
};

const MIC_PHASES: ReadonlySet<Phase> = new Set(['listening', 'thinking', 'speaking']);

const SPEECH_SILENCE: Partial<SilenceOptions> = {
  speechLevel: 0.6,
  quietLevel: 0.35,
  silenceMs: 1000,
  minSpeechMs: 200,
};

const IDLE: SessionState = {
  phase: 'idle',
  mic: 'closed',
  heard: false,
  paused: null,
  turns: 0,
  interruptible: false,
  stopped: null,
};

export class VoiceSession {
  private current: SessionState = { ...IDLE };
  private listeners = new Set<() => void>();
  private detector: SilenceDetector;
  private detectorKind: Detector = 'level';
  private readonly silence: Partial<SilenceOptions>;
  private readonly replyGraceMs: number;
  private readonly noRunMs: number;
  private busy = false;
  private hidden = false;
  private typing = false;
  private manualPaused = false;
  private resumeTo: 'listening' | 'speaking' | null = null;
  private turnOpen = false;
  private sawBusy = false;
  private runDone = false;
  private thinkingSince = 0;
  private graceUntil: number | null = null;
  private toSay: string[] = [];
  private muted = false;
  private spoke = false;
  private readonly barge = new BargeIn();
  private saying = '';
  private cutOff: string[] = [];

  constructor(
    private readonly effects: Effects,
    options: SessionOptions = {},
  ) {
    this.silence = options.silence ?? {};
    this.detector = new SilenceDetector(this.silence);
    this.replyGraceMs = options.replyGraceMs ?? 2000;
    this.noRunMs = options.noRunMs ?? 20_000;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = (): SessionState => this.current;
  get active(): boolean {
    return this.current.phase !== 'idle';
  }
  get awaitingReply(): boolean {
    return this.turnOpen;
  }
  private set(patch: Partial<Omit<SessionState, 'phase'>>) {
    this.current = { ...this.current, ...patch };
    for (const listener of this.listeners) listener();
  }
  private move(event: SessionEvent, patch: Partial<SessionState> & { phase: Phase }): boolean {
    if (!SESSION_TRANSITIONS[event][this.current.phase]?.includes(patch.phase)) return false;
    this.set(patch);
    return true;
  }
  private get blocked(): boolean {
    return this.hidden || this.typing || this.manualPaused;
  }
  private get pauseReason(): PauseReason {
    return this.hidden ? 'hidden' : this.typing ? 'typing' : 'manual';
  }
  private get canInterrupt(): boolean {
    return this.detectorKind === 'speech' && this.barge.allowed;
  }
  get detecting(): Detector {
    return this.detectorKind;
  }

  private applyDetector(kind: Detector) {
    if (kind === this.detectorKind) return;
    this.detectorKind = kind;
    this.detector = new SilenceDetector(
      kind === 'speech' ? { ...this.silence, ...SPEECH_SILENCE } : this.silence,
    );
    this.set({ interruptible: this.canInterrupt });
  }

  start(): void {
    if (this.active) return;
    this.manualPaused = false;
    this.forgetTurn();
    this.turnOpen = false;
    this.sawBusy = false;
    this.barge.restart();
    if (
      this.move('start', {
        ...IDLE,
        turns: 0,
        interruptible: this.canInterrupt,
        phase: 'listening',
      })
    )
      this.enterListening();
  }

  stop(reason: StopReason = 'stopped', message: string | null = null): void {
    if (!this.active) return;
    const wasSpeaking =
      this.current.phase === 'speaking' ||
      (this.current.phase === 'paused' && this.resumeTo === 'speaking');
    this.resumeTo = null;
    this.manualPaused = false;
    this.turnOpen = false;
    this.forgetTurn();
    this.move('stop', {
      ...IDLE,
      turns: this.current.turns,
      interruptible: this.current.interruptible,
      stopped: { reason, message },
    });
    this.effects.cancelRecording();
    if (wasSpeaking) this.effects.stopSpeech();
  }

  skip(): void {
    if (this.current.phase !== 'speaking') return;
    this.effects.stopSpeech();
    this.toSay = [];
    this.muted = true;
    this.closeMic();
    if (this.move('wait', { phase: 'thinking' })) this.listenWhileWorking();
  }

  private forgetTurn() {
    this.toSay = [];
    this.muted = false;
    this.spoke = false;
    this.runDone = false;
    this.graceUntil = null;
    this.barge.reset();
    this.saying = '';
    this.cutOff = [];
  }

  private openMic() {
    this.detector.reset();
    this.barge.reset();
    this.set({ mic: 'opening', heard: false });
    this.effects.startRecording();
  }

  private closeMic() {
    if (this.current.mic === 'closed') return;
    this.effects.cancelRecording();
    this.set({ mic: 'closed', heard: false });
  }

  private enterListening() {
    this.closeMic();
    this.detector.reset();
    if (this.blocked) {
      this.resumeTo = 'listening';
      this.move('listen', {
        phase: 'paused',
        paused: this.pauseReason,
        mic: 'closed',
        heard: false,
      });
      return;
    }
    if (this.move('listen', { phase: 'listening', paused: null, mic: 'closed', heard: false }))
      this.openMic();
  }

  private listenWhileWorking() {
    if (this.current.phase !== 'thinking') return;
    if (this.toSay.length && !this.typing && !this.manualPaused) {
      this.speakNext('speak');
      return;
    }
    if (this.blocked) this.closeMic();
    else if (this.current.mic === 'closed') this.openMic();
  }

  private backToWork() {
    this.closeMic();
    this.resumeTo = null;
    if (this.move('back', { phase: 'thinking', paused: null, heard: false }))
      this.listenWhileWorking();
  }

  private afterUtterance() {
    if (this.turnOpen) this.backToWork();
    else this.enterListening();
  }

  micOpened(detector: Detector): void {
    if (this.current.mic !== 'opening' || !MIC_PHASES.has(this.current.phase)) return;
    this.applyDetector(detector);
    if (this.current.phase === 'speaking' && !this.current.interruptible) this.closeMic();
    else this.set({ mic: 'live' });
  }

  failed(message: string): void {
    this.stop('error', message);
  }

  level(level: number, now: number): void {
    if (this.current.mic !== 'live') return;
    const phase = this.current.phase;
    if (phase === 'speaking') {
      if (!this.current.interruptible) return;
      if (this.barge.heard(level, now)) this.interrupt();
      return;
    }
    const event = this.detector.push(level, now);
    if (phase === 'thinking') {
      if (this.detector.heard && this.move('hear', { phase: 'listening', heard: true }))
        this.barge.settled(true);
      return;
    }
    if (phase !== 'listening') return;
    if (this.detector.heard !== this.current.heard) this.set({ heard: this.detector.heard });
    if (event === 'silence') this.finishUtterance();
    else if (event === 'nothing') {
      if (this.turnOpen) {
        this.countFalseBarge();
        this.backToWork();
      } else this.stop('silence-timeout', 'Voice mode stopped: nothing heard for 30 seconds.');
    }
  }

  private interrupt() {
    this.effects.stopSpeech();
    this.cutOff = [this.saying, ...this.toSay].filter(Boolean);
    this.toSay = [];
    this.muted = true;
    this.closeMic();
    this.barge.began();
    if (this.move('interrupt', { phase: 'listening', heard: false })) this.openMic();
  }

  private countFalseBarge() {
    if (!this.barge.settled(false)) return;
    this.toSay = [...this.cutOff, ...this.toSay];
    this.cutOff = [];
    this.muted = false;
    if (!this.canInterrupt) this.set({ interruptible: false });
  }

  sendNow(): void {
    if (this.current.phase === 'listening' && this.current.mic === 'live' && this.detector.heard)
      this.finishUtterance();
  }

  utteranceLimit(): void {
    if (this.current.mic !== 'live') return;
    if (this.current.phase === 'listening' && this.detector.heard) {
      this.finishUtterance();
      return;
    }
    if (this.current.phase === 'listening' && this.turnOpen) {
      this.backToWork();
      return;
    }
    this.closeMic();
    this.openMic();
  }

  private finishUtterance() {
    if (this.move('finishUtterance', { phase: 'transcribing', mic: 'closed' }))
      this.effects.finishRecording();
  }

  transcribed(text: string | null): void {
    if (this.current.phase !== 'transcribing') return;
    const words = text?.trim() ?? '';
    if (!words) {
      this.countFalseBarge();
      this.afterUtterance();
      return;
    }
    this.barge.settled(true);
    this.cutOff = [];
    if (this.move('send', { phase: 'sending' })) this.effects.send(words);
  }

  sent(ok: boolean, now: number): void {
    if (this.current.phase !== 'sending') return;
    if (!ok) {
      this.stop('send-failed', 'Couldn’t send that. Your words are in the message box.');
      return;
    }
    this.thinkingSince = now;
    this.sawBusy = this.busy;
    this.forgetTurn();
    this.turnOpen = true;
    if (this.move('sent', { phase: 'thinking' })) this.listenWhileWorking();
  }

  setBusy(busy: boolean, now: number): void {
    const was = this.busy;
    this.busy = busy;
    if (was === busy || !this.turnOpen) return;
    if (busy) {
      this.sawBusy = true;
      this.runDone = false;
      this.graceUntil = null;
    } else if (this.sawBusy) {
      this.runDone = true;
      this.graceUntil = now + this.replyGraceMs;
    }
  }

  say(text: string): void {
    const words = text.trim();
    if (!words || this.muted || !this.turnOpen) return;
    this.spoke = true;
    this.toSay.push(words);
    if (this.current.phase === 'thinking' && !this.typing && !this.manualPaused)
      this.speakNext('speak');
  }

  private speakNext(event: 'speak' | null) {
    const text = this.toSay.join(' ');
    this.toSay = [];
    this.saying = text;
    if (event) {
      this.closeMic();
      if (!this.move(event, { phase: 'speaking' })) return;
    }
    this.effects.speak(text);
    if (event && this.current.interruptible && this.current.phase === 'speaking' && !this.blocked)
      this.openMic();
  }

  speechEnded(): void {
    if (this.current.phase !== 'speaking') return;
    if (this.toSay.length) {
      this.speakNext(null);
      return;
    }
    this.closeMic();
    if (this.move('wait', { phase: 'thinking' })) this.listenWhileWorking();
  }

  private finishTurn() {
    this.turnOpen = false;
    this.set({ turns: this.current.turns + 1 });
    this.enterListening();
  }

  tick(now: number): void {
    if (this.current.phase !== 'thinking' || this.toSay.length) return;
    if (!this.busy && !this.sawBusy && this.spoke && !this.runDone) {
      this.runDone = true;
      this.graceUntil = this.thinkingSince + this.replyGraceMs;
    }
    if (this.runDone && this.graceUntil !== null && now >= this.graceUntil) {
      this.finishTurn();
      return;
    }
    if (!this.sawBusy && now - this.thinkingSince >= this.noRunMs) this.finishTurn();
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.reconcileBlock();
  }
  setTyping(typing: boolean): void {
    this.typing = typing;
    this.reconcileBlock();
  }
  pauseManual(): void {
    if (!this.active || this.manualPaused) return;
    this.manualPaused = true;
    this.reconcileBlock();
  }
  resumeManual(): void {
    if (!this.active || !this.manualPaused) return;
    this.manualPaused = false;
    this.reconcileBlock();
  }

  private reconcileBlock() {
    const phase = this.current.phase;
    if (this.blocked) {
      if (phase === 'listening') {
        this.closeMic();
        this.resumeTo = 'listening';
        this.move('block', { phase: 'paused', paused: this.pauseReason, heard: false });
      } else if (phase === 'speaking') {
        if (this.typing || this.manualPaused) {
          this.effects.pauseSpeech();
          this.closeMic();
          this.resumeTo = 'speaking';
          this.move('block', { phase: 'paused', paused: this.pauseReason });
        } else {
          this.closeMic();
        }
      } else if (phase === 'thinking') this.closeMic();
      else if (phase === 'paused') this.set({ paused: this.pauseReason });
      return;
    }
    if (phase === 'thinking') {
      this.listenWhileWorking();
      return;
    }
    if (phase === 'speaking') {
      if (this.current.interruptible && this.current.mic === 'closed') this.openMic();
      return;
    }
    if (phase !== 'paused') return;
    const target = this.resumeTo;
    this.resumeTo = null;
    if (target === 'speaking') {
      this.effects.resumeSpeech();
      if (
        this.move('resumeSpeech', { phase: 'speaking', paused: null }) &&
        this.current.interruptible
      )
        this.openMic();
    } else if (this.turnOpen) this.backToWork();
    else this.enterListening();
  }
}
