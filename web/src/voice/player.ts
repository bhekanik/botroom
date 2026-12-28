import { playerActivity } from './player-activity';
import { runBrowserLoop, runServerLoop, type RunnerHost } from './player-runners';
import {
  chunkSections,
  clearMediaSession,
  estimateChunkDuration,
  globalPosition,
  locateGlobalTime,
  syncMediaSession,
  totalDuration,
  type SpeechSection,
} from './player-timeline';
import {
  browserPlayerEnv,
  BrowserVoiceFallback,
  CLEARED,
  IDLE,
  nextPlayerStatus,
  PLAYER_TRANSITIONS,
  RATES,
  type AudioLike,
  type PlayerChrome,
  type PlayerEnv,
  type PlayerEvent,
  type PlayerState,
  type PlayerStatus,
  type PlayRequest,
} from './player-types';
import { chunkSpeech } from './speech-text';
import {
  bookmarkTextHash,
  clearBookmark,
  loadBookmark,
  saveBookmark,
  type PlaybackBookmark,
} from './voice-bookmarks';

export {
  browserPlayerEnv,
  BrowserVoiceFallback,
  PLAYER_TRANSITIONS,
  RATES,
  type PlayerChrome,
  type PlayerEnv,
  type PlayerEvent,
  type PlayerState,
  type PlayerStatus,
  type PlayRequest,
};

export class Player {
  private current: PlayerState = { ...IDLE };
  private listeners = new Set<() => void>();
  private session = 0;
  private request: PlayRequest | null = null;
  private textHash = '';
  private chunks: string[] = [];
  private chunkDurations: number[] = [];
  private currentChunk = 0;
  private localTime = 0;
  private paused = false;
  private internalPause = false;
  private droppingAudio = false;
  private abort: AbortController | null = null;
  private audio: AudioLike | null = null;
  private resumeAudio: (() => void) | null = null;
  private restartChunk: (() => void) | null = null;
  private jumpChunk: (() => void) | null = null;
  private pendingJump: { chunk: number; offsetSec: number } | null = null;

  constructor(private readonly envFactory: () => PlayerEnv = browserPlayerEnv) {}
  private get env(): PlayerEnv {
    return this.envFactory();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = (): PlayerState => this.current;
  savedPosition(id: string): PlaybackBookmark | null {
    return loadBookmark(id);
  }
  sections(): SpeechSection[] {
    return chunkSections(this.chunks, this.chunkDurations);
  }
  private set(patch: Partial<PlayerState>) {
    this.current = { ...this.current, ...patch };
    for (const listener of this.listeners) listener();
    this.syncSessionControls();
  }

  private move(event: PlayerEvent, patch: Partial<Omit<PlayerState, 'status'>> = {}): boolean {
    const status = nextPlayerStatus(this.current.status, event);
    if (!status) return false;
    this.set({ ...patch, status });
    return true;
  }

  private takeJump(): { chunk: number; offsetSec: number } | null {
    const jump = this.pendingJump;
    this.pendingJump = null;
    return jump;
  }

  get supported(): boolean {
    const env = this.env;
    return !!env.synth && !!env.Utterance;
  }

  play(request: PlayRequest) {
    this.stop();
    const mine = ++this.session;
    const engine = request.engine === 'server' && request.fetchAudio ? 'server' : 'browser';
    this.request = { ...request, engine };
    this.paused = false;
    this.pendingJump = null;
    this.currentChunk = 0;
    this.localTime = 0;
    this.textHash = bookmarkTextHash(request.text);

    if (engine === 'browser' && !this.supported) {
      this.move('stop', {
        ...CLEARED,
        botId: request.botId ?? null,
        chrome: request.chrome ?? 'bar',
        rate: request.rate,
        error:
          'This browser can’t read aloud. A server voice in Settings → Tools → Voice works anywhere.',
      });
      return;
    }

    if (request.prepare) {
      const controller = (this.abort = new AbortController());
      this.move('play', {
        id: request.id,
        botId: request.botId ?? null,
        chrome: request.chrome ?? 'bar',
        title: request.title,
        chunk: 0,
        chunks: 0,
        rate: request.rate,
        position: 0,
        duration: 0,
        resumedFrom: null,
        preparing: true,
        buffering: false,
        adapted: false,
        error: null,
      });
      void request
        .prepare(controller.signal)
        .catch(() => null)
        .then((prepared) => {
          if (mine !== this.session) return;
          const finalText = prepared?.text?.trim() ? prepared.text : request.text;
          this.startChunks(mine, finalText, Boolean(prepared?.adapted));
        });
      return;
    }

    this.startChunks(mine, request.text, false);
  }

  private startChunks(mine: number, text: string, adapted: boolean) {
    if (mine !== this.session || !this.request) return;
    const request = this.request;
    const engine = request.engine;
    this.chunks = chunkSpeech(
      text,
      engine === 'server' ? { first: 300, max: 1200 } : { first: 160, max: 240 },
    );
    if (!this.chunks.length) {
      this.move('stop', {
        ...CLEARED,
        rate: request.rate,
        error: 'There’s nothing to read in that message.',
      });
      return;
    }
    this.chunkDurations = this.chunks.map((chunk) => estimateChunkDuration(chunk));
    const total = totalDuration(this.chunkDurations);
    let startChunk = 0;
    let startOffset = 0;
    let resumedFrom: number | null = null;
    if (typeof request.startAt === 'number' && request.startAt > 0) {
      const located = locateGlobalTime(this.chunkDurations, request.startAt);
      startChunk = located.chunk;
      startOffset = located.offsetSec;
    } else if (request.preserveBookmark !== false && !request.fromStart) {
      const saved = loadBookmark(request.id, this.textHash);
      if (saved && saved.globalSec >= 2) {
        const located = locateGlobalTime(this.chunkDurations, saved.globalSec);
        startChunk = located.chunk;
        startOffset = located.offsetSec;
        resumedFrom = saved.globalSec;
      }
    }
    this.currentChunk = startChunk;
    this.localTime = startOffset;
    this.move('play', {
      id: request.id,
      botId: request.botId ?? null,
      chrome: request.chrome ?? 'bar',
      title: request.title,
      chunk: startChunk,
      chunks: this.chunks.length,
      rate: request.rate,
      position: globalPosition(this.chunkDurations, startChunk, startOffset),
      duration: total,
      resumedFrom,
      preparing: false,
      buffering: false,
      adapted,
      error: null,
    });
    const host = this.makeHost(mine);
    void (engine === 'server'
      ? runServerLoop(host, startChunk, startOffset)
      : runBrowserLoop(host, startChunk));
  }

  private makeHost(mine: number): RunnerHost {
    const self = this;
    return {
      get env() {
        return self.env;
      },
      get request() {
        return self.request!;
      },
      get supported() {
        return self.supported;
      },
      get rate() {
        return self.current.rate;
      },
      get paused() {
        return self.paused;
      },
      get internalPause() {
        return self.internalPause;
      },
      get droppingAudio() {
        return self.droppingAudio;
      },
      get chunks() {
        return self.chunks;
      },
      set chunks(value) {
        self.chunks = value;
      },
      get chunkDurations() {
        return self.chunkDurations;
      },
      set chunkDurations(value) {
        self.chunkDurations = value;
      },
      get currentChunk() {
        return self.currentChunk;
      },
      set currentChunk(value) {
        self.currentChunk = value;
      },
      get localTime() {
        return self.localTime;
      },
      set localTime(value) {
        self.localTime = value;
      },
      isCurrent: () => mine === self.session,
      setAbort: (controller) => {
        self.abort = controller;
      },
      setRequestEngine: (engine) => {
        if (self.request) self.request = { ...self.request, engine };
      },
      setAudio: (audio) => {
        self.audio = audio;
      },
      dropAudio: () => self.dropAudio(),
      setPaused: (paused) => {
        self.paused = paused;
      },
      setResumeAudio: (fn) => {
        self.resumeAudio = fn;
      },
      setRestartChunk: (fn) => {
        self.restartChunk = fn;
      },
      setJumpChunk: (fn) => {
        self.jumpChunk = fn;
      },
      takeJump: () => self.takeJump(),
      set: (patch) => self.set(patch),
      move: (event, patch) => self.move(event, patch),
      persistBookmark: () => self.persistBookmark(),
      fail: (message) => self.fail(mine, message),
      stop: (options) => self.stop(options),
    };
  }

  pause() {
    if (!nextPlayerStatus(this.current.status, 'pause')) return;
    this.paused = true;
    this.internalPause = true;
    try {
      if (this.request?.engine === 'browser') this.env.synth?.pause();
      else this.audio?.pause();
    } finally {
      this.internalPause = false;
    }
    this.persistBookmark();
    this.move('pause');
  }

  resume() {
    if (!nextPlayerStatus(this.current.status, 'resume')) return;
    this.paused = false;
    if (this.request?.engine === 'browser') {
      const synth = this.env.synth;
      if (synth) {
        if (synth.paused === false && synth.speaking === false && this.restartChunk) {
          this.restartChunk();
          this.move('resume', { error: null });
          return;
        }
        synth.resume();
      }
    } else if (this.resumeAudio) {
      this.resumeAudio();
      return;
    } else if (this.audio) {
      const mine = this.session;
      this.audio.play().then(
        () => {
          if (mine === this.session) this.move('started', { error: null });
        },
        () => {
          if (mine === this.session)
            this.set({ error: 'Your browser blocked playback. Tap play again.' });
        },
      );
      return;
    }
    this.move(this.audio || this.request?.engine === 'browser' ? 'resume' : 'resumeWait', {
      error: null,
    });
  }

  seekBy(deltaSec: number) {
    if (this.current.status === 'idle' || !this.chunks.length || !Number.isFinite(deltaSec)) return;
    this.seekTo(this.current.position + deltaSec);
  }

  seekTo(targetSec: number) {
    if (this.current.status === 'idle' || !this.chunks.length || !Number.isFinite(targetSec))
      return;
    const target = locateGlobalTime(this.chunkDurations, targetSec);
    const nextPos = globalPosition(this.chunkDurations, target.chunk, target.offsetSec);
    if (
      this.request?.engine === 'server' &&
      target.chunk === this.currentChunk &&
      this.audio &&
      !this.pendingJump
    ) {
      const measured = this.audio.duration;
      const limit =
        typeof measured === 'number' && Number.isFinite(measured) && measured > 0
          ? Math.max(0, measured - 0.05)
          : Math.max(0, (this.chunkDurations[target.chunk] ?? 1) - 0.05);
      const local = Math.max(0, Math.min(limit, target.offsetSec));
      this.audio.currentTime = local;
      this.localTime = local;
      this.set({
        position: globalPosition(this.chunkDurations, target.chunk, local),
        resumedFrom: null,
      });
      this.persistBookmark();
      return;
    }
    this.pendingJump = target;
    this.currentChunk = target.chunk;
    this.localTime = target.offsetSec;
    this.set({ chunk: target.chunk, position: nextPos, resumedFrom: null });
    this.persistBookmark();
    this.jumpChunk?.();
  }

  restart() {
    if (this.current.status === 'idle') return;
    if (this.request?.id) clearBookmark(this.request.id);
    this.seekTo(0);
  }

  setRate(rate: number) {
    if (!Number.isFinite(rate) || rate < 0.5 || rate > 2) return;
    this.set({ rate });
    if (this.audio) this.audio.playbackRate = rate;
    if (this.request?.engine === 'browser' && this.current.status === 'playing')
      this.restartChunk?.();
  }

  stop(options: { completed?: boolean } = {}) {
    if (this.request && this.request.preserveBookmark !== false) {
      if (options.completed) clearBookmark(this.request.id);
      else this.persistBookmark();
    }
    this.session++;
    this.abort?.abort();
    this.abort = null;
    try {
      this.env.synth?.cancel();
    } catch {}
    this.dropAudio();
    this.request = null;
    this.textHash = '';
    this.chunks = [];
    this.chunkDurations = [];
    this.currentChunk = 0;
    this.localTime = 0;
    this.paused = false;
    this.resumeAudio = null;
    this.restartChunk = null;
    this.jumpChunk = null;
    this.pendingJump = null;
    clearMediaSession();
    if (this.current.status !== 'idle' || this.current.error)
      this.move('stop', { ...CLEARED, rate: this.current.rate });
  }

  private persistBookmark() {
    if (!this.request || this.request.preserveBookmark === false || !this.chunks.length) return;
    saveBookmark({
      id: this.request.id,
      chunk: this.currentChunk,
      offsetSec: this.localTime,
      globalSec: globalPosition(this.chunkDurations, this.currentChunk, this.localTime),
      totalSec: totalDuration(this.chunkDurations),
      textHash: this.textHash,
      updatedAt: Date.now(),
    });
  }

  private syncSessionControls() {
    if (this.current.status === 'idle') return;
    syncMediaSession(
      {
        title: this.current.title,
        state: this.current.status === 'paused' ? 'paused' : 'playing',
        position: this.current.position,
        duration: this.current.duration,
        rate: this.current.rate,
      },
      {
        onPlay: () => this.resume(),
        onPause: () => this.pause(),
        onSeekBackward: (offset) => this.seekBy(-offset),
        onSeekForward: (offset) => this.seekBy(offset),
        onSeekTo: (time) => this.seekTo(time),
        onStop: () => this.stop(),
      },
    );
  }

  private dropAudio() {
    if (!this.audio) return;
    this.droppingAudio = true;
    try {
      this.audio.onended = null;
      this.audio.onerror = null;
      this.audio.onpause = null;
      this.audio.onplay = null;
      this.audio.ontimeupdate = null;
      this.audio.onloadedmetadata = null;
      this.audio.pause();
      this.audio = null;
    } finally {
      this.droppingAudio = false;
    }
  }

  private fail(mine: number, message: string) {
    if (mine !== this.session) return;
    this.stop();
    this.set({ error: message });
  }
}

export const player = new Player();
player.subscribe(() => {
  const now = player.snapshot();
  playerActivity.set(
    now.chrome !== 'none' && (now.status !== 'idle' || now.error !== null) ? now : null,
  );
});
