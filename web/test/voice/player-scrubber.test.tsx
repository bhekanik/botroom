import { fireEvent, render, screen } from '@testing-library/react';
import { PlayerScrubber } from '@/voice/VoiceWave';

function scrubber(position: number) {
  const onCommit = vi.fn();
  render(
    <PlayerScrubber
      position={position}
      duration={100}
      preparing={false}
      buffering={false}
      onCommit={onCommit}
    />,
  );
  return { onCommit, slider: screen.getByRole('slider', { name: 'Playback position' }) };
}

test.each([
  ['ArrowRight', false, 45],
  ['ArrowLeft', false, 35],
  ['ArrowRight', true, 55],
  ['ArrowLeft', true, 25],
  ['Home', false, 0],
  ['End', false, 99],
])('%s (shift %s) moves the playback once, to %i seconds', (key, shiftKey, seconds) => {
  const { onCommit, slider } = scrubber(40);
  fireEvent.keyDown(slider, { key, shiftKey });
  fireEvent.keyUp(slider, { key, shiftKey });
  expect(onCommit.mock.calls).toEqual([[seconds]]);
});

test('the position reads as a time, not as a count of seconds', () => {
  const { slider } = scrubber(65);
  expect(slider.getAttribute('aria-valuetext')).toBe('1:05 of 1:40');
});
