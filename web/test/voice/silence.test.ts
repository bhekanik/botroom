import { describe, expect, it } from 'vitest';
import { levelOf } from '@/voice/recorder';
import { SilenceDetector } from '@/voice/silence';

const FRAME = 256,
  RATE = 16_000;
function frame(amplitude: number, offset = 0): Uint8Array {
  return Uint8Array.from({ length: FRAME }, (_, i) =>
    Math.round(128 + 127 * amplitude * Math.sin((2 * Math.PI * 220 * (i + offset)) / RATE)),
  );
}
function noise(amplitude: number, seed: number): Uint8Array {
  let x = seed;
  return Uint8Array.from({ length: FRAME }, () => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return Math.round(128 + 127 * amplitude * ((x / 4294967296) * 2 - 1));
  });
}
function run(script: [number | 'room', number][]) {
  const detector = new SilenceDetector();
  let now = 0,
    fired: number | null = null;
  for (const [loudness, ms] of script) {
    for (let t = 0; t < ms; t += 16, now += 16) {
      const level = levelOf(loudness === 'room' ? noise(0.03, now) : frame(loudness, now));
      const event = detector.push(level, now);
      if (event === 'silence' && fired === null) fired = now;
    }
  }
  return { fired, heard: detector.heard };
}

describe('SilenceDetector', () => {
  it('room noise and a click shorter than the minimum speech time are not speech, so they send nothing', () => {
    const { fired, heard } = run([
      ['room', 600],
      [0.4, 1000],
      ['room', 3000],
    ]);
    expect(heard).toBe(true);
    expect(fired).not.toBeNull();
    expect(run([['room', 5000]])).toMatchObject({ heard: false, fired: null });
    expect(
      run([
        [0, 300],
        [0.5, 100],
        [0, 4000],
      ]),
    ).toMatchObject({ heard: false, fired: null });
  });
});
