import { estimateChunkDuration, globalPosition, totalDuration } from './player-timeline';
import {
  BrowserVoiceFallback,
  pickVoice,
  type AudioLike,
  type AudioOutcome,
  type PlayerEnv,
  type PlayerEvent,
  type PlayerState,
  type PlayRequest,
} from './player-types';
import { chunkSpeech, stripCaramelAnnotations } from './speech-text';

export type BrowserChunkOutcome = 'done' | 'restart' | 'jump' | 'failed' | 'cancelled';

export type RunnerHost = {
  readonly env: PlayerEnv;
  readonly request: PlayRequest;
  readonly supported: boolean;
  readonly rate: number;
  readonly paused: boolean;
  readonly internalPause: boolean;
  readonly droppingAudio: boolean;
  chunks: string[];
  chunkDurations: number[];
  currentChunk: number;
  localTime: number;
  isCurrent: () => boolean;
  setAbort: (controller: AbortController | null) => void;
  setRequestEngine: (engine: 'browser' | 'server') => void;
  setAudio: (audio: AudioLike | null) => void;
  dropAudio: () => void;
  setPaused: (paused: boolean) => void;
  setResumeAudio: (fn: (() => void) | null) => void;
  setRestartChunk: (fn: (() => void) | null) => void;
  setJumpChunk: (fn: (() => void) | null) => void;
  takeJump: () => { chunk: number; offsetSec: number } | null;
  set: (patch: Partial<PlayerState>) => void;
  move: (event: PlayerEvent, patch?: Partial<Omit<PlayerState, 'status'>>) => boolean;
  persistBookmark: () => void;
  fail: (message: string) => void;
  stop: (options?: { completed?: boolean }) => void;
};

function speakBrowserChunk(host: RunnerHost, text: string): Promise<BrowserChunkOutcome> {
  const spoken = stripCaramelAnnotations(text);
  if (!spoken) return Promise.resolve('done');
  const env = host.env;
  return new Promise<BrowserChunkOutcome>((resolve) => {
    const utterance = new env.Utterance!(spoken);
    utterance.rate = host.rate;
    const voice = pickVoice(env.synth!.getVoices(), host.request.voiceName, env.lang?.() ?? 'en');
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    let settled = false;
    const settle = (value: BrowserChunkOutcome) => {
      if (settled) return;
      settled = true;
      host.setRestartChunk(null);
      host.setJumpChunk(null);
      resolve(value);
    };
    utterance.onend = () => settle('done');
    utterance.onerror = (event) =>
      settle(
        !host.isCurrent()
          ? 'done'
          : event.error === 'canceled' || event.error === 'interrupted'
            ? 'cancelled'
            : 'failed',
      );
    host.setRestartChunk(() => {
      settle('restart');
      env.synth!.cancel();
    });
    host.setJumpChunk(() => {
      settle('jump');
      env.synth!.cancel();
    });
    env.synth!.speak(utterance);
  });
}

export async function runBrowserLoop(host: RunnerHost, startChunk = 0): Promise<void> {
  let index = Math.max(0, Math.min(host.chunks.length - 1, startChunk));
  while (index < host.chunks.length) {
    if (!host.isCurrent()) return;
    const queued = host.takeJump();
    if (queued) index = queued.chunk;
    host.currentChunk = index;
    host.localTime = 0;
    host.move(host.paused ? 'held' : 'started', {
      chunk: index,
      position: globalPosition(host.chunkDurations, index, 0),
    });
    let finished: BrowserChunkOutcome;
    do {
      finished = await speakBrowserChunk(host, host.chunks[index]!);
      if (!host.isCurrent()) return;
      if (finished === 'failed')
        return host.fail(
          'The browser voice stopped. Try again, or pick another voice in Settings → Tools → Voice.',
        );
      if (finished === 'cancelled') return host.stop();
    } while (finished === 'restart');
    const after = host.takeJump();
    if (finished === 'jump' && after) {
      index = after.chunk;
      continue;
    }
    index++;
  }
  if (host.isCurrent()) host.stop({ completed: true });
}

async function playAudioChunk(
  host: RunnerHost,
  audio: AudioLike,
  url: string,
  index: number,
  startOffset: number,
  signal: AbortSignal,
): Promise<AudioOutcome> {
  if (signal.aborted) return 'ended';
  let onAbort: (() => void) | undefined;
  try {
    return await new Promise<AudioOutcome>((resolve) => {
      let settled = false;
      const finish = (outcome: AudioOutcome) => {
        if (settled) return;
        settled = true;
        host.setJumpChunk(null);
        host.setResumeAudio(null);
        resolve(outcome);
      };
      onAbort = () => finish('ended');
      signal.addEventListener('abort', onAbort, { once: true });
      host.setJumpChunk(() => finish('jump'));
      host.setAudio(audio);
      audio.src = url;
      audio.playbackRate = host.rate;
      audio.preservesPitch = true;

      const applyDuration = () => {
        if (
          typeof audio.duration === 'number' &&
          Number.isFinite(audio.duration) &&
          audio.duration > 0
        ) {
          host.chunkDurations[index] = audio.duration;
          host.set({
            duration: totalDuration(host.chunkDurations),
            position: globalPosition(host.chunkDurations, index, audio.currentTime ?? startOffset),
          });
        }
      };
      audio.onloadedmetadata = applyDuration;
      if (startOffset > 0) audio.currentTime = startOffset;
      host.localTime = startOffset;
      host.set({
        chunk: index,
        position: globalPosition(host.chunkDurations, index, startOffset),
      });
      audio.ontimeupdate = () => {
        if (!host.isCurrent()) return;
        const time = typeof audio.currentTime === 'number' ? audio.currentTime : host.localTime;
        host.localTime = time;
        if (
          typeof audio.duration === 'number' &&
          Number.isFinite(audio.duration) &&
          audio.duration > 0 &&
          host.chunkDurations[index] !== audio.duration
        )
          host.chunkDurations[index] = audio.duration;
        host.set({
          position: globalPosition(host.chunkDurations, index, time),
          duration: totalDuration(host.chunkDurations),
        });
        host.persistBookmark();
      };
      audio.onpause = () => {
        if (!host.isCurrent() || host.internalPause || host.droppingAudio || audio.ended || settled)
          return;
        if (!host.paused) {
          host.setPaused(true);
          if (typeof audio.currentTime === 'number') host.localTime = audio.currentTime;
          host.persistBookmark();
          host.move('held', {
            position: globalPosition(host.chunkDurations, index, host.localTime),
          });
        }
      };
      audio.onplay = () => {
        if (!host.isCurrent() || settled) return;
        if (host.paused) {
          host.setPaused(false);
          host.move('started', { error: null });
        }
      };
      audio.onended = () => finish('ended');
      audio.onerror = () => finish('error');

      const start = () =>
        void audio.play().then(
          () => {
            if (!host.isCurrent() || settled) return;
            applyDuration();
            if (startOffset > 0 && typeof audio.currentTime === 'number' && audio.currentTime < 0.2)
              audio.currentTime = startOffset;
            host.move('started', { error: null });
          },
          (error: { name?: string }) => {
            if (!host.isCurrent() || settled) return finish('ended');
            if (error?.name === 'NotAllowedError') {
              host.setPaused(true);
              host.setResumeAudio(() => {
                host.setResumeAudio(null);
                host.setPaused(false);
                start();
              });
              host.move('held', { error: 'Your browser blocked automatic playback. Tap play.' });
              return;
            }
            finish('error');
          },
        );
      if (signal.aborted) return;
      if (host.paused) {
        host.setResumeAudio(() => {
          host.setResumeAudio(null);
          host.setPaused(false);
          start();
        });
        host.move('held');
      } else {
        start();
      }
    });
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
    host.dropAudio();
  }
}

export async function runServerLoop(
  host: RunnerHost,
  startChunk = 0,
  initialOffset = 0,
): Promise<void> {
  const controller = new AbortController();
  host.setAbort(controller);
  const blobs = new Map<number, Promise<Blob>>();
  const fetchChunk = (idx: number) => {
    if (idx < 0 || idx >= host.chunks.length || blobs.has(idx)) return;
    const promise = host.request.fetchAudio!(host.chunks[idx]!, controller.signal);
    promise.catch(() => {});
    blobs.set(idx, promise);
  };
  let index = Math.max(0, Math.min(host.chunks.length - 1, startChunk));
  let offsetSec = Math.max(0, initialOffset);
  while (index < host.chunks.length) {
    if (!host.isCurrent()) return;
    const queued = host.takeJump();
    if (queued) {
      index = queued.chunk;
      offsetSec = queued.offsetSec;
    }
    host.currentChunk = index;
    host.localTime = offsetSec;
    const hadCached = blobs.has(index);
    if (!hadCached) host.set({ buffering: true });
    fetchChunk(index);
    let blob: Blob;
    try {
      blob = await blobs.get(index)!;
    } catch (error) {
      host.set({ buffering: false });
      if (!host.isCurrent()) return;
      if (error instanceof BrowserVoiceFallback && host.supported) {
        controller.abort();
        host.chunks = chunkSpeech(host.chunks.slice(index).join(' '), { first: 160, max: 240 });
        host.chunkDurations = host.chunks.map((chunk) => estimateChunkDuration(chunk));
        host.setRequestEngine('browser');
        host.setAbort(null);
        host.set({
          chunk: 0,
          chunks: host.chunks.length,
          duration: totalDuration(host.chunkDurations),
          position: 0,
          error: null,
        });
        return runBrowserLoop(host, 0);
      }
      return host.fail(
        error instanceof Error && error.message
          ? error.message
          : 'Couldn’t get the voice. Try again.',
      );
    }
    if (!host.isCurrent()) return;
    host.set({ buffering: false });
    const midJump = host.takeJump();
    if (midJump) {
      index = midJump.chunk;
      offsetSec = midJump.offsetSec;
      continue;
    }
    fetchChunk(index + 1);
    host.dropAudio();
    const audio = host.env.createAudio!();
    const outcome = await host.env.withAudioUrl!(blob, (url) =>
      playAudioChunk(host, audio, url, index, offsetSec, controller.signal),
    ).catch((): AudioOutcome => 'error');
    if (!host.isCurrent()) return;
    if (outcome === 'error') return host.fail('That audio couldn’t be played.');
    const after = host.takeJump();
    if (outcome === 'jump' && after) {
      index = after.chunk;
      offsetSec = after.offsetSec;
      continue;
    }
    offsetSec = 0;
    index++;
  }
  if (host.isCurrent()) host.stop({ completed: true });
}
