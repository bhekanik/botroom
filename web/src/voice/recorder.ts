import { decideRecorder, initialRecorderSnapshot } from './recorder.machine';
import type { RecorderEvent } from './recorder.machine';

export type RecorderErrorCode = 'unsupported' | 'denied' | 'no-mic' | 'failed' | 'cancelled';
export class RecorderError extends Error {
  readonly code: RecorderErrorCode;
  constructor(code: RecorderErrorCode, message: string) {
    super(message);
    this.name = 'RecorderError';
    this.code = code;
  }
}
export const RECORDER_MESSAGES: Record<Exclude<RecorderErrorCode, 'cancelled'>, string> = {
  unsupported:
    'This browser can’t record audio here. Dictation needs Chrome, Safari or Firefox over HTTPS or localhost.',
  denied:
    'Microphone access is blocked. Allow it for this site in your browser’s settings, then try again.',
  'no-mic': 'No microphone found. Connect one and try again.',
  failed: 'The microphone stopped working. Try again.',
};

export type Recording = { blob: Blob; ms: number; reason: 'stopped' | 'limit' };

type RecorderLike = {
  state: string;
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
};
type Env = {
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  MediaRecorder?: {
    new (stream: MediaStream, options?: { mimeType?: string }): RecorderLike;
    isTypeSupported?: (type: string) => boolean;
  };
  AudioContext?: new () => AudioContext;
  requestAnimationFrame: (callback: () => void) => number;
  cancelAnimationFrame: (id: number) => void;
  setTimeout: (callback: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  now: () => number;
};
export function browserEnv(): Env {
  const w = window as unknown as { webkitAudioContext?: Env['AudioContext'] };
  return {
    ...(navigator.mediaDevices?.getUserMedia
      ? {
          getUserMedia: (constraints: MediaStreamConstraints) =>
            navigator.mediaDevices.getUserMedia(constraints),
        }
      : {}),
    ...(typeof MediaRecorder !== 'undefined'
      ? { MediaRecorder: MediaRecorder as unknown as Env['MediaRecorder'] }
      : {}),
    ...((window.AudioContext ?? w.webkitAudioContext)
      ? { AudioContext: (window.AudioContext ?? w.webkitAudioContext)! }
      : {}),
    requestAnimationFrame: (callback) => window.requestAnimationFrame(callback),
    cancelAnimationFrame: (id) => window.cancelAnimationFrame(id),
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: (id) => window.clearTimeout(id),
    now: () => performance.now(),
  };
}

export function levelOf(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const centred = (samples[i]! - 128) / 128;
    sum += centred * centred;
  }
  return samples.length ? Math.min(1, Math.sqrt(sum / samples.length) * 3.5) : 0;
}

const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: RecorderError) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}

type Resources = {
  attempt: number;
  env: Env;
  start: ReturnType<typeof pending<void>>;
  stream: MediaStream | null;
  recorder: RecorderLike | null;
  context: AudioContext | null;
  analyser: AnalyserNode | null;
  samples: Uint8Array<ArrayBuffer> | null;
  frame: number | null;
  timer: number | null;
  chunks: Blob[];
  startedAt: number;
  finish: (ReturnType<typeof pending<Recording>> & { reason: Recording['reason'] }) | null;
};

type OwnerEvent =
  | Exclude<RecorderEvent, { type: 'granted' | 'data' | 'error' | 'denied' }>
  | { type: 'granted'; attempt: number; stream: MediaStream }
  | { type: 'data'; attempt: number; data: Blob }
  | { type: 'error' | 'denied'; attempt: number; error?: RecorderError };

export class Recorder {
  private snapshot = initialRecorderSnapshot();
  private resources: Resources | null = null;

  constructor(
    private readonly options: {
      maxMs: number;
      onLevel?: (level: number) => void;
      onStream?: (stream: MediaStream | null) => void;
      onLimit?: (recording: Promise<Recording>) => void;
      onError?: (error: RecorderError) => void;
      env?: Env;
    },
  ) {}
  private get env(): Env {
    return this.options.env ?? browserEnv();
  }

  get active(): boolean {
    return !this.snapshot.matches('idle');
  }
  get recording(): boolean {
    return this.snapshot.matches('recording');
  }

  start(): Promise<void> {
    return this.send({ type: 'start' })?.start ?? Promise.resolve();
  }

  stop(): Promise<Recording> {
    return (
      this.send({ type: 'stop' })?.recording ??
      Promise.reject(new RecorderError('cancelled', 'Not recording.'))
    );
  }

  cancel(): void {
    this.send({ type: 'cancel' });
  }

  private current(resource: Resources): boolean {
    return this.resources === resource && resource.attempt === this.snapshot.context.attempt;
  }

  private send(
    event: OwnerEvent,
  ): { start?: Promise<void>; recording?: Promise<Recording> } | undefined {
    const previous = this.snapshot;
    const modelEvent = 'attempt' in event ? { type: event.type, attempt: event.attempt } : event;
    const decision = decideRecorder(previous, modelEvent);
    this.snapshot = decision.snapshot;
    if (decision.disposition !== 'applied') {
      if (event.type === 'granted') this.closeTracks(event.stream);
      return;
    }
    for (const effect of decision.effects) {
      const resource = this.resources;
      switch (effect) {
        case 'acquire': {
          const env = this.env;
          const next: Resources = {
            attempt: this.snapshot.context.attempt,
            env,
            start: pending<void>(),
            stream: null,
            recorder: null,
            context: null,
            analyser: null,
            samples: null,
            frame: null,
            timer: null,
            chunks: [],
            startedAt: 0,
            finish: null,
          };
          this.resources = next;
          void this.acquire(next);
          return { start: next.start.promise };
        }
        case 'startRecorder':
          if (resource && event.type === 'granted') {
            resource.stream = event.stream;
            this.startRecorder(resource);
            if (this.current(resource) && resource.stream) this.announce(resource.stream);
          }
          break;
        case 'append':
          if (resource && event.type === 'data' && event.data.size)
            resource.chunks.push(event.data);
          break;
        case 'sample':
          if (resource) this.sample(resource);
          break;
        case 'finish':
          if (resource)
            return {
              recording: this.beginFinish(resource, event.type === 'limit' ? 'limit' : 'stopped'),
            };
          break;
        case 'reuseFinish':
          if (resource?.finish) return { recording: resource.finish.promise };
          break;
        case 'discard':
          if (resource) this.settle(resource, 'cancelled');
          break;
        case 'fail':
          if (resource)
            this.settle(
              resource,
              'failed',
              'error' in event ? event.error : undefined,
              previous.matches('recording'),
            );
          break;
        case 'complete':
          if (resource) this.settle(resource, 'complete');
          break;
      }
    }
  }

  private async acquire(resource: Resources): Promise<void> {
    const { env, attempt } = resource;
    try {
      if (!env.getUserMedia || !env.MediaRecorder) {
        this.send({
          type: 'denied',
          attempt,
          error: new RecorderError('unsupported', RECORDER_MESSAGES.unsupported),
        });
        return;
      }
      const stream = await env.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      this.send({ type: 'granted', attempt, stream });
    } catch (error) {
      const name =
        typeof error === 'object' && error !== null && 'name' in error ? error.name : undefined;
      const code =
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'denied'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'no-mic'
            : 'failed';
      this.send({
        type: 'denied',
        attempt,
        error: new RecorderError(code, RECORDER_MESSAGES[code]),
      });
    }
  }

  private startRecorder(resource: Resources): void {
    const { env, attempt, stream } = resource;
    if (!stream || !env.MediaRecorder) return;
    let constructed = false;
    try {
      const type = TYPES.find((candidate) => env.MediaRecorder?.isTypeSupported?.(candidate));
      if (!this.current(resource)) return;
      const recorder = new env.MediaRecorder(stream, type ? { mimeType: type } : {});
      if (!this.current(resource)) {
        this.detachRecorder(recorder);
        return;
      }
      resource.recorder = recorder;
      constructed = true;
      recorder.ondataavailable = (event) => {
        this.send({ type: 'data', attempt, data: event.data });
      };
      recorder.onerror = () => {
        this.send({ type: 'error', attempt });
      };
      recorder.onstop = () => {
        this.send({ type: 'stopped', attempt });
      };
      resource.startedAt = env.now();
      if (!this.current(resource)) return;
      recorder.start();
      if (!this.current(resource)) return;
      this.meter(resource);
      if (!this.current(resource)) return;
      const timer = env.setTimeout(() => {
        const cancelEpoch = this.snapshot.context.cancelEpoch;
        const result = this.send({ type: 'limit', attempt })?.recording;
        if (
          result &&
          attempt === this.snapshot.context.attempt &&
          cancelEpoch === this.snapshot.context.cancelEpoch
        )
          this.notifyLimit(result);
      }, this.options.maxMs);
      if (this.current(resource)) resource.timer = timer;
      else env.clearTimeout(timer);
      if (!this.current(resource)) return;
      this.send({ type: 'started', attempt });
      resource.start.resolve();
    } catch {
      const code = constructed ? 'failed' : 'unsupported';
      this.send({
        type: 'error',
        attempt,
        error: new RecorderError(code, RECORDER_MESSAGES[code]),
      });
    }
  }

  private beginFinish(resource: Resources, reason: Recording['reason']): Promise<Recording> {
    const finish = { ...pending<Recording>(), reason };
    resource.finish = finish;
    try {
      resource.recorder?.stop();
    } catch {
      this.send({ type: 'error', attempt: resource.attempt });
    }
    return finish.promise;
  }

  private settle(
    resource: Resources,
    outcome: 'cancelled' | 'failed' | 'complete',
    error?: RecorderError,
    notify = false,
  ): void {
    const finish = resource.finish;
    const cancelEpoch = this.snapshot.context.cancelEpoch;
    let recording: Recording | undefined;
    if (outcome === 'complete' && finish) {
      try {
        recording = {
          blob: new Blob(resource.chunks, {
            type: resource.recorder?.mimeType || resource.chunks[0]?.type || 'audio/webm',
          }),
          ms: resource.env.now() - resource.startedAt,
          reason: finish.reason,
        };
      } catch {
        outcome = 'failed';
      }
    }
    this.resources = null;
    this.release(resource);
    if (cancelEpoch !== this.snapshot.context.cancelEpoch) {
      outcome = 'cancelled';
      recording = undefined;
      notify = false;
    }
    const failure =
      outcome === 'cancelled'
        ? new RecorderError('cancelled', 'Cancelled.')
        : (error ?? new RecorderError('failed', RECORDER_MESSAGES.failed));
    this.send({ type: 'released', attempt: resource.attempt });
    resource.start.reject(failure);
    if (recording) finish?.resolve(recording);
    else finish?.reject(failure);
    if (notify) {
      try {
        void Promise.resolve(this.options.onError?.(failure)).catch(() => {});
      } catch {}
    }
  }

  private notifyLimit(recording: Promise<Recording>): void {
    void recording.catch(() => {});
    try {
      void Promise.resolve(this.options.onLimit?.(recording)).catch(() => {});
    } catch {}
  }

  private closeTracks(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {}
    }
  }

  private detachRecorder(recorder: RecorderLike): void {
    recorder.ondataavailable = null;
    recorder.onstop = null;
    recorder.onerror = null;
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch {}
  }

  private release(resource: Resources): void {
    const { env } = resource;
    if (resource.timer !== null) {
      try {
        env.clearTimeout(resource.timer);
      } catch {}
    }
    if (resource.frame !== null) {
      try {
        env.cancelAnimationFrame(resource.frame);
      } catch {}
    }
    if (resource.recorder) this.detachRecorder(resource.recorder);
    if (resource.stream) {
      this.closeTracks(resource.stream);
      this.announce(null);
    }
    this.closeContext(resource.context);
    resource.timer = null;
    resource.frame = null;
    resource.stream = null;
    resource.recorder = null;
    resource.context = null;
    resource.analyser = null;
    resource.samples = null;
    resource.chunks = [];
    this.level(0);
  }

  private closeContext(context: AudioContext | null): void {
    try {
      void context?.close().catch(() => {});
    } catch {}
  }

  private announce(stream: MediaStream | null): void {
    try {
      this.options.onStream?.(stream);
    } catch {}
  }

  private level(value: number): void {
    try {
      this.options.onLevel?.(value);
    } catch {}
  }

  private meter(resource: Resources): void {
    const { env, stream } = resource;
    if (!env.AudioContext || !this.options.onLevel || !stream) return;
    let context: AudioContext | null = null;
    try {
      context = new env.AudioContext();
      if (!this.current(resource)) {
        this.closeContext(context);
        return;
      }
      resource.context = context;
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      context.createMediaStreamSource(stream).connect(analyser);
      if (!this.current(resource)) return;
      resource.analyser = analyser;
      resource.samples = new Uint8Array(analyser.fftSize);
      this.scheduleFrame(resource);
    } catch {
      if (resource.context === context) resource.context = null;
      this.closeContext(context);
    }
  }

  private scheduleFrame(resource: Resources): void {
    const id = resource.env.requestAnimationFrame(() => {
      this.send({ type: 'meter', attempt: resource.attempt });
    });
    if (this.current(resource)) resource.frame = id;
    else resource.env.cancelAnimationFrame(id);
  }

  private sample(resource: Resources): void {
    resource.frame = null;
    try {
      if (!resource.analyser || !resource.samples) return;
      resource.analyser.getByteTimeDomainData(resource.samples);
      if (!this.current(resource) || !this.recording) return;
      this.level(levelOf(resource.samples));
      if (this.current(resource) && this.recording) this.scheduleFrame(resource);
    } catch {}
  }
}
