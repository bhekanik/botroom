import { describe, expect, it, vi } from 'vitest';
import { BrowserVoiceFallback, Player, type PlayerEnv } from '@/voice/player';

const flush = async (times = 6) => {
  for (let i = 0; i < times; i++) await Promise.resolve();
};

function serverRig() {
  const audios: {
    src: string;
    playbackRate: number;
    plays: number;
    paused: boolean;
    end: () => void;
    onended: (() => void) | null;
    play: () => Promise<void>;
    pause: () => void;
    onerror: (() => void) | null;
  }[] = [];
  const urls = new Set<string>();
  let n = 0;
  const gates: {
    text: string;
    resolve: (b: Blob) => void;
    reject: (e: Error) => void;
    signal: AbortSignal;
  }[] = [];
  const fetchAudio = vi.fn(
    (text: string, signal: AbortSignal) =>
      new Promise<Blob>((resolve, reject) => {
        gates.push({ text, resolve, reject, signal });
      }),
  );
  const env: PlayerEnv = {
    createAudio: () => {
      const a = {
        src: '',
        playbackRate: 1,
        plays: 0,
        paused: true,
        onended: null as (() => void) | null,
        onerror: null as (() => void) | null,
        end() {
          a.paused = true;
          a.onended?.();
        },
        play: async () => {
          a.plays++;
          a.paused = false;
        },
        pause: () => {
          a.paused = true;
        },
      };
      audios.push(a);
      return a as never;
    },
    withAudioUrl: async (_blob, play) => {
      const url = `blob:${++n}`;
      urls.add(url);
      try {
        return await play(url);
      } finally {
        urls.delete(url);
      }
    },
  };
  return {
    player: new Player(() => env),
    audios,
    urls,
    gates,
    fetchAudio,
    ready: (i: number) => gates[i]!.resolve(new Blob(['x'])),
  };
}
const req = (extra = {}) => ({
  id: 'm1',
  title: 'Butler',
  text: 'First sentence. Second sentence.',
  engine: 'browser' as const,
  rate: 1,
  ...extra,
});

describe('premium voice', () => {
  it('releases the playing audio URL when stopped before the chunk ends', async () => {
    const r = serverRig();
    r.player.play(req({ engine: 'server', fetchAudio: r.fetchAudio }));
    r.ready(0);
    await flush();
    expect(r.urls.size).toBe(1);
    expect(r.audios[0]?.paused).toBe(false);
    r.player.stop();
    await flush();
    expect(r.audios[0]?.paused).toBe(true);
    expect(r.urls.size).toBe(0);
  });

  it('Stop while loading, then audio arriving, plays nothing and leaves no url', async () => {
    const r = serverRig();
    r.player.play(req({ engine: 'server', fetchAudio: r.fetchAudio }));
    r.player.stop();
    r.ready(0);
    await flush();
    expect(r.audios).toHaveLength(0);
    expect(r.urls.size).toBe(0);
    expect(r.player.snapshot().status).toBe('idle');
  });
});

describe('the server voice hands over to the browser voice', () => {
  function both() {
    const spoken: string[] = [];
    const synth = {
      speak: vi.fn((u: { text: string; onend: (() => void) | null }) => {
        spoken.push(u.text);
        setTimeout(() => u.onend?.(), 0);
      }),
      cancel: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      getVoices: () => [{ name: 'Daniel', lang: 'en-GB' }],
    };
    class U {
      onend = null;
      onerror = null;
      rate = 1;
      voice: unknown = null;
      lang = '';
      constructor(public text: string) {}
    }
    const env: PlayerEnv = {
      synth,
      Utterance: U as never,
      lang: () => 'en-GB',
      createAudio: () => {
        throw new Error('no audio expected');
      },
      withAudioUrl: (_blob, play) => play('blob:x'),
    };
    return { player: new Player(() => env), spoken };
  }
  it('reads the whole message in the browser voice when the server says to, without an error', async () => {
    const { player, spoken } = both();
    const fetchAudio = vi.fn(async () => {
      throw new BrowserVoiceFallback('Your speech server isn’t answering.');
    });
    player.play(req({ engine: 'server', text: 'First sentence. Second sentence.', fetchAudio }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(spoken.join(' ')).toBe('First sentence. Second sentence.');
    expect(player.snapshot().error).toBeNull();
    expect(player.snapshot().status).toBe('idle');
    expect(fetchAudio).toHaveBeenCalledTimes(1);
  });
});
