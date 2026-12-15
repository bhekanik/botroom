import { VoiceSession } from '@/voice/voice-session';
import type { Effects, Phase } from '@/voice/voice-session-types';

function rig() {
  const log: string[] = [];
  const effects: Effects = {
    startRecording: () => log.push('record'),
    finishRecording: () => log.push('finish'),
    cancelRecording: () => log.push('cancel'),
    send: (text) => log.push(`send:${text}`),
    speak: (text) => log.push(`speak:${text}`),
    pauseSpeech: () => log.push('pause-speech'),
    resumeSpeech: () => log.push('resume-speech'),
    stopSpeech: () => log.push('stop-speech'),
  };
  const s = new VoiceSession(effects);
  let now = 0;
  const api = {
    s,
    log,
    state: () => s.snapshot(),
    async say(ms = 800) {
      s.micOpened('level');
      for (let t = 0; t < ms; t += 16) {
        now += 16;
        s.level(0.9, now);
      }
      for (let t = 0; t < 1500; t += 16) {
        now += 16;
        s.level(0, now);
      }
    },
    at: () => now,
    recording: () =>
      log.reduce(
        (open, entry) =>
          entry === 'record' ? true : entry === 'finish' || entry === 'cancel' ? false : open,
        false,
      ),
    count: (entry: string) => log.filter((e) => e === entry).length,
  };
  return api;
}

describe('listens while the bot works', () => {
  it('words said during a run go at once, as a steer, and it goes back to work', async () => {
    const r = rig();
    r.s.start();
    await r.say();
    r.s.transcribed('Plan my week');
    r.s.sent(true, r.at());
    r.s.setBusy(true, r.at());
    expect(r.state()).toMatchObject({ phase: 'thinking', mic: 'opening' });
    await r.say();
    expect(r.state().phase).toBe('transcribing');
    r.s.transcribed('And keep Friday free');
    expect(r.log.filter((e) => e.startsWith('send'))).toEqual([
      'send:Plan my week',
      'send:And keep Friday free',
    ]);
    r.s.sent(true, r.at());
    expect(r.state().phase).toBe('thinking');
  });
});

describe('barge-in', () => {
  it('never listens over its own voice with only a loudness meter', async () => {
    const r = rig();
    r.s.start();
    await r.say();
    r.s.transcribed('Tell me a story');
    r.s.sent(true, r.at());
    expect(r.recording()).toBe(true);
    r.s.say('Once upon a time.');
    expect(r.state()).toMatchObject({ phase: 'speaking', mic: 'closed', interruptible: false });
    expect(r.recording()).toBe(false);
    r.s.micOpened('level');
    for (let i = 1; i <= 100; i++) r.s.level(0.9, r.at() + i * 16);
    expect(r.recording()).toBe(false);
    expect(r.state().phase).toBe('speaking');
    expect(r.log.filter((entry) => entry.startsWith('send:'))).toEqual(['send:Tell me a story']);
    expect(r.count('stop-speech')).toBe(0);
  });

  it('closes the microphone while it speaks when the speech detector stops hearing in time', () => {
    const r = rig();
    r.s.start();
    r.s.micOpened('speech');
    for (let t = 32; t <= 800; t += 32) r.s.level(0.9, t);
    for (let t = 832; t <= 2000; t += 32) r.s.level(0, t);
    r.s.transcribed('Tell me a story');
    r.s.sent(true, 2000);
    r.s.say('Once upon a time.');
    expect(r.state()).toMatchObject({ phase: 'speaking', mic: 'opening', interruptible: true });
    r.s.micOpened('level');
    expect(r.state()).toMatchObject({ phase: 'speaking', mic: 'closed', interruptible: false });
    expect(r.recording()).toBe(false);
  });
});

describe('Esc and Stop', () => {
  it.each(['transcribing', 'speaking'] as const)(
    'end everything at once from %s',
    async (phase) => {
      const r = rig();
      r.s.start();
      await r.say();
      if (phase === 'speaking') {
        r.s.transcribed('Words');
        r.s.sent(true, r.at());
        r.s.say('Reply');
      }
      expect(r.state().phase).toBe(phase);
      r.s.stop();
      expect(r.state()).toMatchObject({
        phase: 'idle',
        mic: 'closed',
        stopped: { reason: 'stopped' },
      });
      expect(r.count('cancel')).toBeGreaterThanOrEqual(1);
      expect(r.count('stop-speech')).toBe(phase === 'speaking' ? 1 : 0);
      const before = r.log.length;
      r.s.transcribed('late');
      r.s.say('late');
      r.s.sent(true, 0);
      r.s.speechEnded();
      r.s.setBusy(false, 0);
      r.s.level(0.5, 0);
      r.s.tick(1e9);
      expect(r.log.length).toBe(before);
      expect(r.state().phase).toBe('idle');
    },
  );
});

describe('a hidden tab', () => {
  it('a hidden tab closes the microphone and listens again when it is visible', () => {
    const r = rig();
    r.s.start();
    r.s.micOpened('level');
    r.s.setHidden(true);
    expect(r.state()).toMatchObject({ phase: 'paused', paused: 'hidden', mic: 'closed' });
    expect(r.count('cancel')).toBe(1);
    r.s.level(0.5, 0);
    expect(r.state().heard).toBe(false);
    r.s.setHidden(false);
    expect(r.state()).toMatchObject({ phase: 'listening', mic: 'opening', paused: null });
    expect(r.count('record')).toBe(2);
  });

  it('a hidden tab while speaking closes the microphone and keeps playing the reply', async () => {
    const r = rig();
    r.s.start();
    r.s.micOpened('speech');
    for (let t = 0; t < 300; t += 16) r.s.level(0.8, t);
    for (let t = 300; t <= 1400; t += 16) r.s.level(0, t);
    r.s.transcribed('Read the summary');
    r.s.sent(true, 1500);
    r.s.setBusy(true, 1600);
    r.s.say('Here is the summary.');
    r.s.micOpened('speech');
    expect(r.state()).toMatchObject({ phase: 'speaking', mic: 'live' });
    r.s.setHidden(true);
    expect(r.state()).toMatchObject({ phase: 'speaking', mic: 'closed' });
    expect(r.count('pause-speech')).toBe(0);
    r.s.setHidden(false);
    expect(r.state()).toMatchObject({ phase: 'speaking', mic: 'opening' });
  });
});

describe('the recording the session holds', () => {
  const NEXT: Record<Phase, readonly Phase[]> = {
    idle: ['listening'],
    listening: ['transcribing', 'thinking', 'paused', 'idle'],
    transcribing: ['sending', 'listening', 'thinking', 'paused', 'idle'],
    sending: ['thinking', 'idle'],
    thinking: ['listening', 'speaking', 'paused', 'idle'],
    speaking: ['listening', 'thinking', 'paused', 'idle'],
    paused: ['listening', 'thinking', 'speaking', 'idle'],
  };

  it('is one at a time, is held exactly while the microphone shows open, and never outside listening, thinking or speaking', () => {
    let x = 7919;
    const random = (n: number) => {
      x = (x * 1664525 + 1013904223) % 4294967296;
      return Math.floor((x / 4294967296) * n);
    };
    let open = 0;
    const effects: Effects = {
      startRecording: () => {
        open++;
        expect(open, 'two recordings open at once').toBe(1);
      },
      finishRecording: () => {
        open = 0;
      },
      cancelRecording: () => {
        open = 0;
      },
      send: () => {},
      speak: () => {},
      pauseSpeech: () => {},
      resumeSpeech: () => {},
      stopSpeech: () => {},
    };
    const session = new VoiceSession(effects, { replyGraceMs: 300, noRunMs: 500 });
    const seen = new Set<Phase>(['idle']);
    let phase: Phase = session.snapshot().phase,
      now = 0;
    session.subscribe(() => {
      const next = session.snapshot().phase;
      if (next !== phase) {
        expect(NEXT[phase], `${phase} to ${next}`).toContain(next);
        seen.add(next);
        phase = next;
      }
    });
    const calls: (() => void)[] = [
      () => session.start(),
      () => {
        if (random(25) === 0) session.stop();
      },
      () => session.skip(),
      () => session.micOpened(random(2) === 0 ? 'speech' : 'level'),
      () => {
        if (random(40) === 0) session.failed('boom');
      },
      () => {
        session.micOpened(random(2) === 0 ? 'speech' : 'level');
        for (let i = 0; i < 40; i++) session.level(0.5, (now += 16));
        for (let i = 0; i < 100; i++) session.level(0, (now += 16));
      },
      () => session.sendNow(),
      () => {
        if (random(6) === 0) session.utteranceLimit();
      },
      () => session.transcribed(random(3) ? 'words' : null),
      () => session.sent(random(5) > 0, now),
      () => session.setBusy(random(2) === 0, now),
      () => session.say('a reply'),
      () => session.speechEnded(),
      () => session.tick(now),
      () => session.setHidden(random(2) === 0),
      () => session.setTyping(random(2) === 0),
    ];
    for (let step = 0; step < 4000; step++) {
      now += random(400);
      calls[random(calls.length)]!();
      const state = session.snapshot();
      expect(state.mic !== 'closed', `step ${step}, ${state.phase}`).toBe(open === 1);
      if (open)
        expect(['listening', 'thinking', 'speaking'], `step ${step}`).toContain(state.phase);
      if (state.phase === 'speaking' && state.mic === 'live')
        expect(state.interruptible, `step ${step}`).toBe(true);
      expect(state.paused !== null, `step ${step}`).toBe(state.phase === 'paused');
      if (state.phase !== 'idle') expect(state.stopped, `step ${step}`).toBeNull();
    }
    expect([...seen].sort()).toEqual(Object.keys(NEXT).sort());
  });
});
