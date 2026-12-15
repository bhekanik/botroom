import { expect, it } from 'vitest';
import { layoutBubbles, type BubbleRequest } from '@/world/bubble-layout';

const approval: BubbleRequest<null> = {
  id: 'job-finder',
  kind: 'speech',
  priority: 0,
  el: null,
  tail: null,
  anchorX: 275,
  headY: 237,
  drawn: 34,
  width: 164,
  height: 26,
};

const room = { w: 390, h: 338 };
const floor = { left: 252, top: 181, right: 298, bottom: 257 };
const pendant = { left: 105, top: 6, right: 161, bottom: 60 };

it('keeps the approval readable above the floor lamp while its speaker moves', () => {
  for (const anchorX of [255, 275, 295]) {
    const [bubble] = layoutBubbles([{ ...approval, anchorX }], room, [], [pendant, floor]);
    expect(bubble?.mode).toBe('full');
    expect(bubble!.top + approval.height).toBeLessThan(floor.top);
    expect(bubble!.left).toBeLessThan(anchorX);
    expect(bubble!.left + approval.width).toBeGreaterThan(anchorX);
    expect(bubble!.tailVisible).toBe(false);
  }
});

it('shifts speech beside the pendant without losing its pointer to the speaker', () => {
  const [bubble] = layoutBubbles(
    [{ ...approval, anchorX: 202, headY: 81 }],
    room,
    [],
    [pendant, floor],
  );
  expect(bubble?.mode).toBe('full');
  expect(bubble!.left).toBeGreaterThan(pendant.right);
  expect(bubble!.tailVisible).toBe(true);
});

it('keeps the tail off a lamp even when the label clears it', () => {
  const [bubble] = layoutBubbles([{ ...approval, headY: 185 }], room, [], [floor]);
  expect(bubble?.mode).toBe('full');
  expect(bubble!.tailVisible).toBe(false);
});
