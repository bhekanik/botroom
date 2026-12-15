import { describe, expect, it, vi } from 'vitest';
import { Recorder, type Recording } from '@/voice/recorder';

type Env = NonNullable<ConstructorParameters<typeof Recorder>[0]['env']>;
type Controls = { fault: 'construct' | 'start' | null };

function resources() {
  const tracks: { live: boolean; stop(): void }[] = [];
  const timers: { fn(): void; live: boolean }[] = [];
  const frames: { fn(): void; live: boolean }[] = [];
  const grants: { resolve(stream: MediaStream): void; reject(error: Error): void }[] = [];
  const contexts: { closed: boolean }[] = [];
  const controls: Controls = { fault: null };
  const stream = () => {
    const own = [0, 1].map(() => ({
      live: true,
      stop() {
        this.live = false;
      },
    }));
    tracks.push(...own);
    return { getTracks: () => own } as unknown as MediaStream;
  };
  class Media {
    static all: Media[] = [];
    static isTypeSupported() {
      return true;
    }
    state = 'inactive';
    mimeType = 'audio/webm';
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      if (controls.fault === 'construct') throw new Error('construct');
      Media.all.push(this);
    }
    start() {
      this.state = 'recording';
      if (controls.fault === 'start') throw new Error('start');
    }
    stop() {
      this.state = 'inactive';
    }
  }
  class Context {
    closed = false;
    constructor() {
      contexts.push(this);
    }
    createAnalyser() {
      return {
        fftSize: 256,
        getByteTimeDomainData(samples: Uint8Array) {
          samples.fill(160);
        },
      };
    }
    createMediaStreamSource() {
      return { connect() {} };
    }
    close() {
      this.closed = true;
      return Promise.resolve();
    }
  }
  const env: Env = {
    getUserMedia: () =>
      new Promise<MediaStream>((resolve, reject) => grants.push({ resolve, reject })),
    MediaRecorder: Media,
    AudioContext: Context as unknown as Env['AudioContext'],
    requestAnimationFrame: (fn) => {
      const frame = {
        fn() {
          frame.live = false;
          fn();
        },
        live: true,
      };
      frames.push(frame);
      return frames.length;
    },
    cancelAnimationFrame: (id) => {
      const frame = frames[id - 1];
      if (frame) frame.live = false;
    },
    setTimeout: (fn) => {
      timers.push({ fn, live: true });
      return timers.length;
    },
    clearTimeout: (id) => {
      const timer = timers[id - 1];
      if (timer) timer.live = false;
    },
    now: () => 1200,
  };
  const onLimit = vi.fn<(recording: Promise<Recording>) => void>();
  const onError = vi.fn();
  const recorder = new Recorder({ maxMs: 5000, env, onLimit, onError, onLevel: () => {} });
  const grant = () => {
    const waiting = grants.shift();
    if (!waiting) throw new Error('No pending permission');
    waiting.resolve(stream());
  };
  const last = () => {
    const media = Media.all.at(-1);
    if (!media) throw new Error('No recorder');
    return media;
  };
  const start = async () => {
    const started = recorder.start();
    grant();
    await started;
    return last();
  };
  const closed = () => {
    expect(tracks.every((track) => !track.live)).toBe(true);
    expect(timers.every((timer) => !timer.live)).toBe(true);
    expect(frames.every((frame) => !frame.live)).toBe(true);
    expect(contexts.every((context) => context.closed)).toBe(true);
    expect(recorder.active).toBe(false);
  };
  return {
    recorder,
    controls,
    onLimit,
    onError,
    grant,
    grants,
    start,
    closed,
  };
}

describe('Recorder resource invariants', () => {
  it.each(['construct', 'start'] as const)(
    'closes every acquired track after a %s startup exception and can retry',
    async (fault) => {
      const r = resources();
      r.controls.fault = fault;
      const started = r.recorder.start();
      r.grant();
      await expect(started).rejects.toMatchObject({
        code: fault === 'construct' ? 'unsupported' : 'failed',
      });
      r.closed();
      expect(r.onLimit).not.toHaveBeenCalled();
      r.controls.fault = null;
      await r.start();
      r.recorder.cancel();
      r.closed();
    },
  );

  it('keeps a new attempt alive when old permission is granted or denied after cancel', async () => {
    const r = resources();
    const old = r.recorder.start();
    const oldPermission = r.grants.shift();
    r.recorder.cancel();
    await expect(old).rejects.toMatchObject({ code: 'cancelled' });
    await r.start();
    const late = {
      live: true,
      stop() {
        this.live = false;
      },
    };
    oldPermission?.resolve({ getTracks: () => [late] } as unknown as MediaStream);
    await Promise.resolve();
    expect(late.live).toBe(false);
    expect(r.recorder.recording).toBe(true);
    r.recorder.cancel();
    const denied = r.recorder.start();
    const denial = r.grants.shift();
    r.recorder.cancel();
    await expect(denied).rejects.toMatchObject({ code: 'cancelled' });
    await r.start();
    denial?.reject(new Error('late denial'));
    await Promise.resolve();
    expect(r.recorder.recording).toBe(true);
    r.recorder.cancel();
    r.closed();
  });

  it('a recording error releases the microphone and reports the failure', async () => {
    const r = resources();
    const media = await r.start();
    media.onerror?.();
    expect(r.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'failed' }));
    r.closed();
  });
});
