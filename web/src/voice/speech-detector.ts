import type { MicVAD } from '@ricky0123/vad-web';

const ASSETS = '/vad/';
const FRAME_MS = 32;
export const LOAD_WAIT_MS = 4000;

export class SpeechDetector {
  private vad: MicVAD | null = null;
  private loading: Promise<MicVAD | null> | null = null;
  private stream: MediaStream | null = null;
  private chain: Promise<void> = Promise.resolve();
  private closed = false;
  private heardMs = 0;
  private waiting: ((hearing: boolean) => void) | null = null;
  private following = false;
  private slow = false;

  constructor(private readonly onSpeech: (probability: number, at: number) => void) {}

  load(): Promise<MicVAD | null> {
    this.loading ??= import('@ricky0123/vad-web')
      .then(({ MicVAD }) =>
        MicVAD.new({
          model: 'v5',
          baseAssetPath: ASSETS,
          onnxWASMBasePath: ASSETS,
          startOnLoad: false,
          ortConfig: (ort) => {
            ort.env.wasm.numThreads = 1;
            ort.env.wasm.proxy = globalThis.Worker != null;
          },
          getStream: async () => this.current(),
          pauseStream: async () => {},
          resumeStream: async () => this.current(),
          onFrameProcessed: (probabilities) => {
            if (!this.following) return;
            this.slow = false;
            this.heardMs += FRAME_MS;
            this.settle(true);
            this.onSpeech(probabilities.isSpeech, this.heardMs);
          },
        }),
      )
      .then(
        (vad) => {
          if (this.closed) {
            void vad.destroy();
            return null;
          }
          this.vad = vad;
          return vad;
        },
        () => null,
      );
    return this.loading;
  }

  hearing(): Promise<boolean> {
    this.settle(false);
    if (!this.stream || this.closed || this.slow) return Promise.resolve(false);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.slow = true;
        this.settle(false);
      }, LOAD_WAIT_MS);
      this.waiting = (hearing) => {
        clearTimeout(timer);
        resolve(hearing);
      };
    });
  }

  private settle(hearing: boolean): void {
    const waiting = this.waiting;
    this.waiting = null;
    waiting?.(hearing);
  }

  follow(stream: MediaStream | null): void {
    this.stream = stream;
    this.following = false;
    this.settle(false);
    this.chain = this.chain.then(async () => {
      const vad = await this.load();
      if (this.stream !== stream) return;
      try {
        if (!vad || this.closed) throw new Error('No speech detector.');
        if (vad.listening) await vad.pause();
        if (!stream) return;
        await vad.start();
        this.following = this.stream === stream;
      } catch {
        if (this.stream === stream) this.settle(false);
      }
    });
  }

  close(): void {
    this.closed = true;
    this.stream = null;
    this.following = false;
    this.settle(false);
    this.chain = this.chain.then(async () => {
      await this.vad?.destroy().catch(() => {});
      this.vad = null;
    });
  }

  private current(): MediaStream {
    if (!this.stream) throw new Error('No microphone stream.');
    return this.stream;
  }
}
