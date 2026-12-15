import type { RealTimeVADOptions } from '@ricky0123/vad-web';
import { LOAD_WAIT_MS, SpeechDetector } from '@/voice/speech-detector';

const loading = vi.hoisted(() => ({
  options: null as unknown,
  loaded: () => {},
  failed: () => {},
}));
vi.mock('@ricky0123/vad-web', () => ({
  MicVAD: {
    new: (options: unknown) =>
      new Promise((resolve, reject) => {
        loading.options = options;
        loading.failed = () => reject(new Error('no model'));
        loading.loaded = () => {
          const vad = {
            listening: false,
            start: async () => void (vad.listening = true),
            pause: async () => void (vad.listening = false),
            destroy: async () => {},
          };
          resolve(vad);
        };
      }),
  },
}));

const frame = (isSpeech: number) =>
  void (loading.options as RealTimeVADOptions).onFrameProcessed(
    { isSpeech, notSpeech: 1 - isSpeech },
    new Float32Array(512),
  );
const settle = () => vi.advanceTimersByTimeAsync(0);
const stream = () => ({}) as MediaStream;

async function listening() {
  const heard: [number, number][] = [];
  const detector = new SpeechDetector((probability, at) => heard.push([probability, at]));
  void detector.load();
  await vi.dynamicImportSettled();
  let ready: boolean | null = null;
  const open = (next: MediaStream) => {
    ready = null;
    detector.follow(next);
    void detector.hearing().then((hearing) => (ready = hearing));
  };
  open(stream());
  return { detector, heard, open, ready: () => ready };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('it hears only once a frame of this stream has been read, and a late frame of the last stream does not count', async () => {
  const d = await listening();
  await settle();
  expect(d.ready()).toBeNull();
  loading.loaded();
  await settle();
  expect(d.ready()).toBeNull();
  frame(0.1);
  await settle();
  expect(d.ready()).toBe(true);
  d.detector.follow(null);
  d.open(stream());
  frame(0.9);
  expect(d.ready()).toBeNull();
  expect(d.heard).toEqual([[0.1, 32]]);
  await settle();
  frame(0.2);
  await settle();
  expect(d.ready()).toBe(true);
});

test('time is the audio that was read, so frames that arrive in one burst keep their length', async () => {
  const d = await listening();
  loading.loaded();
  await settle();
  for (let i = 0; i < 5; i++) frame(0.9);
  expect(d.heard.map(([, at]) => at)).toEqual([32, 64, 96, 128, 160]);
});

test('a model that is slow is waited for once, and used as soon as it reads a frame', async () => {
  const d = await listening();
  await vi.advanceTimersByTimeAsync(LOAD_WAIT_MS - 1);
  expect(d.ready()).toBeNull();
  await vi.advanceTimersByTimeAsync(1);
  expect(d.ready()).toBe(false);
  d.open(stream());
  await settle();
  expect(d.ready()).toBe(false);
  loading.loaded();
  await settle();
  frame(0.1);
  d.open(stream());
  await settle();
  frame(0.1);
  await settle();
  expect(d.ready()).toBe(true);
});

test('a model that fails to load is not waited for', async () => {
  const d = await listening();
  loading.failed();
  await settle();
  expect(d.ready()).toBe(false);
});
