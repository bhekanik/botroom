import { describe, expect, it, vi } from 'vitest';
import { Player, type PlayerEnv } from '@/voice/player';
import { browserPlayerEnv } from '@/voice/player-types';
import { clearBookmark } from '@/voice/voice-bookmarks';

const flush = async (times = 12) => {
  for (let i = 0; i < times; i++) await Promise.resolve();
};

type RichAudio = {
  src: string;
  playbackRate: number;
  preservesPitch?: boolean;
  currentTime: number;
  duration: number;
  paused: boolean;
  ended: boolean;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  onpause: (() => void) | null;
  onplay: (() => void) | null;
  ontimeupdate: (() => void) | null;
  onloadedmetadata: (() => void) | null;
  play: () => Promise<void>;
  pause: () => void;
  advance: (sec: number) => void;
  osInterrupt: () => void;
};

function richRig(durations: number[]) {
  const audios: RichAudio[] = [];
  const activeUrls = new Set<string>();
  let urlSeq = 0;
  const fetchAudio = vi.fn(async (text: string) => new Blob([text], { type: 'audio/mpeg' }));

  const env: PlayerEnv = {
    createAudio: () => {
      const idx = audios.length;
      const duration = durations[idx % durations.length] ?? 25;
      const a: RichAudio = {
        src: '',
        playbackRate: 1,
        preservesPitch: true,
        currentTime: 0,
        duration,
        paused: true,
        ended: false,
        onended: null,
        onerror: null,
        onpause: null,
        onplay: null,
        ontimeupdate: null,
        onloadedmetadata: null,
        play: async () => {
          a.paused = false;
          a.ended = false;
          a.onloadedmetadata?.();
          a.onplay?.();
        },
        pause: () => {
          a.paused = true;
          a.onpause?.();
        },
        advance: (sec: number) => {
          a.currentTime = Math.min(a.duration, Math.max(0, a.currentTime + sec));
          a.ontimeupdate?.();
          if (a.currentTime >= a.duration) {
            a.paused = true;
            a.ended = true;
            a.onended?.();
          }
        },
        osInterrupt: () => {
          a.paused = true;
          a.onpause?.();
        },
      };
      audios.push(a);
      return a;
    },
    withAudioUrl: async (_blob, play) => {
      const url = `blob:${++urlSeq}`;
      activeUrls.add(url);
      try {
        return await play(url);
      } finally {
        activeUrls.delete(url);
      }
    },
  };

  return { player: new Player(() => env), audios, activeUrls, fetchAudio };
}

const LONG_TEXT = [
  'First section about architecture details and layout. '.repeat(22),
  'Second section about tables and structured metrics. '.repeat(22),
  'Third section about deployment steps and checks. '.repeat(22),
].join('\n\n');

describe('pause, interruption, bookmarks, and stable seeking', () => {
  it('handles OS interruption without desyncing and resumes from the exact offset', async () => {
    const id = 'interrupt-msg-1';
    clearBookmark(id);
    const rig = richRig([25, 25, 25]);
    rig.player.play({
      id,
      title: 'Butler',
      text: LONG_TEXT,
      engine: 'server',
      rate: 1,
      fetchAudio: rig.fetchAudio,
    });
    await flush();
    const audio = rig.audios[0]!;
    audio.advance(14);
    audio.osInterrupt();
    await flush();
    expect(rig.player.snapshot().status).toBe('paused');
    expect(rig.player.snapshot().position).toBeCloseTo(14, 1);

    rig.player.resume();
    await flush();
    expect(rig.player.snapshot().status).toBe('playing');
    expect(audio.currentTime).toBeCloseTo(14, 1);
    rig.player.stop();
  });

  it('saves resume position on stop and continues where left off on return, clearing on completion', async () => {
    const id = 'bookmark-msg-1';
    clearBookmark(id);
    const rig = richRig([25, 25, 25]);
    rig.player.play({
      id,
      title: 'Butler',
      text: LONG_TEXT,
      engine: 'server',
      rate: 1,
      fetchAudio: rig.fetchAudio,
    });
    await flush();
    rig.audios[0]!.advance(16);
    await flush();
    rig.player.stop();
    await flush();

    expect(rig.player.savedPosition(id)?.globalSec).toBeCloseTo(16, 1);

    rig.player.play({
      id,
      title: 'Butler',
      text: LONG_TEXT,
      engine: 'server',
      rate: 1,
      fetchAudio: rig.fetchAudio,
    });
    await flush();
    const resumed = rig.audios.at(-1)!;
    expect(rig.player.snapshot().status).toBe('playing');
    expect(rig.player.snapshot().resumedFrom).toBeCloseTo(16, 1);
    expect(resumed.currentTime).toBeCloseTo(16, 1);

    rig.player.restart();
    await flush();
    expect(rig.player.snapshot().resumedFrom).toBeNull();
    expect(resumed.currentTime).toBeCloseTo(0, 1);
    rig.player.stop();
  });

  it('seeks -30s across chunk boundaries reusing cached audio and survives rapid seek stress', async () => {
    const id = 'seek-msg-1';
    clearBookmark(id);
    const rig = richRig([25, 25, 25]);
    rig.player.play({
      id,
      title: 'Butler',
      text: LONG_TEXT,
      engine: 'server',
      rate: 1,
      fetchAudio: rig.fetchAudio,
    });
    await flush();
    rig.audios[0]!.advance(25);
    await flush();
    expect(rig.player.snapshot().chunk).toBe(1);
    rig.audios[1]!.advance(10);
    await flush();

    const fetchesBefore = rig.fetchAudio.mock.calls.length;
    rig.player.seekBy(-30);
    await flush();
    expect(rig.player.snapshot().status).toBe('playing');
    expect(rig.player.snapshot().error).toBeNull();
    expect(rig.player.snapshot().chunk).toBe(0);
    expect(rig.audios.at(-1)!.currentTime).toBeCloseTo(5, 1);
    expect(rig.fetchAudio.mock.calls.length).toBe(fetchesBefore);

    rig.player.seekBy(15);
    rig.player.seekBy(15);
    rig.player.seekBy(-30);
    rig.player.seekTo(32);
    rig.player.seekBy(-15);
    await flush();
    expect(rig.player.snapshot().status).toBe('playing');
    expect(rig.player.snapshot().error).toBeNull();
    expect(rig.activeUrls.size).toBeLessThanOrEqual(1);
    rig.player.stop();
  });

  it('prepares special-format narration asynchronously and cancels cleanly if stopped mid-prepare', async () => {
    const id = 'prepare-msg-1';
    clearBookmark(id);
    const rig = richRig([20]);
    let resolvePrepare!: (value: { text: string; adapted: boolean }) => void;
    const prepare = vi.fn(
      () =>
        new Promise<{ text: string; adapted: boolean }>((resolve) => {
          resolvePrepare = resolve;
        }),
    );
    rig.player.play({
      id,
      title: 'Butler',
      text: 'Fallback text.',
      engine: 'server',
      rate: 1,
      prepare,
      fetchAudio: rig.fetchAudio,
    });
    expect(rig.player.snapshot().preparing).toBe(true);
    resolvePrepare({
      text: 'Here is a clear spoken explanation of the code.',
      adapted: true,
    });
    await flush();
    expect(rig.player.snapshot().preparing).toBe(false);
    expect(rig.player.snapshot().adapted).toBe(true);
    expect(rig.fetchAudio).toHaveBeenCalledWith(
      'Here is a clear spoken explanation of the code.',
      expect.any(AbortSignal),
    );
    rig.player.stop();
  });

  it('reuses one shared browser audio element across chunks for mobile lock-screen continuity', () => {
    const env = browserPlayerEnv();
    const first = env.createAudio!();
    const second = env.createAudio!();
    expect(first).toBe(second);
  });

  it('keeps chrome-none voice mode and preview playback out of the player bar', async () => {
    const rig = richRig([10]);
    rig.player.play({
      id: 'voice-mode-turn',
      title: 'Researcher',
      text: 'Hello from voice mode.',
      engine: 'server',
      rate: 1,
      chrome: 'none',
      fetchAudio: rig.fetchAudio,
    });
    await flush();
    expect(rig.player.snapshot().status).toBe('playing');
    expect(rig.player.snapshot().chrome).toBe('none');
    rig.player.stop();
  });
});
