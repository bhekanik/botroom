import { describe, expect, it } from 'vitest';
import { nextSpeech, stableMarkdownPrefix } from '@/voice/reply-feed';
import { VoiceSession } from '@/voice/voice-session';
import type { Effects } from '@/voice/voice-session-types';

describe('live voice reply-feed boundaries', () => {
  it('never splits mid-sentence on abbreviations, times, or list numbers', () => {
    expect(nextSpeech(0, '1. Open', false).speak).toBe('');
    expect(nextSpeech(0, 'Dr. Smith arrives at 14:30', false).speak).toBe('');
    const finished = nextSpeech(0, 'Dr. Smith arrives at 14:30. Bring notes.', false);
    expect(finished.speak).toBe('Dr. Smith arrives at 14:30.');
  });

  it('holds unclosed code fences and incomplete markdown tables until complete', () => {
    const partialFence = 'Look at this:\n\n```rust\nfn add(a: i32) -> i32 {\n';
    expect(stableMarkdownPrefix(partialFence, false)).toBe('Look at this:\n');

    const step1 = nextSpeech(0, partialFence, false);
    const fullFence = `${partialFence}  a + 1\n}\n\`\`\`\n\nAll done.`;
    const step2 = nextSpeech(step1.said, fullFence, true);
    const spoken = [step1.speak, step2.speak].filter(Boolean).join(' ');
    expect(spoken).toContain('Look at this');
    expect(spoken).toContain('All done');
    expect(spoken).not.toMatch(/[{}\[\]]|=>|->/);

    const partialTable = 'Summary:\n\n| Name | Score |\n|---|---|\n| Alpha | 9 |';
    expect(stableMarkdownPrefix(partialTable, false)).toBe('Summary:\n');
    const t1 = nextSpeech(0, partialTable, false);
    const t2 = nextSpeech(t1.said, `${partialTable}\n| Beta | 10 |\n\nDone.`, true);
    const tableSpoken = [t1.speak, t2.speak].filter(Boolean).join(' ');
    expect(tableSpoken).toMatch(/2-column table/i);
    expect(tableSpoken).toContain('Name');
    expect(tableSpoken).toContain('Score');
    expect(tableSpoken).toContain('Alpha');
    expect(tableSpoken).toContain('Beta');
    expect(tableSpoken).toContain('Done.');
  });
});

describe('live voice session manual pause and resume', () => {
  it('pauses speaking and closes the mic without ending voice mode, then resumes cleanly', () => {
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
    const session = new VoiceSession(effects);
    session.start();
    session.micOpened('speech');
    let now = 0;
    for (let i = 0; i < 15; i++) session.level(0.9, (now += 32));
    for (let i = 0; i < 40; i++) session.level(0, (now += 32));
    session.transcribed('Explain this.');
    session.sent(true, now);
    session.say('Here is a detailed explanation.');
    expect(session.snapshot().phase).toBe('speaking');

    session.pauseManual();
    expect(session.snapshot()).toMatchObject({ phase: 'paused', paused: 'manual', mic: 'closed' });
    expect(log).toContain('pause-speech');

    session.resumeManual();
    expect(session.snapshot()).toMatchObject({ phase: 'speaking', paused: null });
    expect(log).toContain('resume-speech');
  });
});
