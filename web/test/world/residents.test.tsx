import { World } from '@/world/World';
import { act, fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { roomById } from '@/world/scenes/rooms';
import { seededFace } from '@/faces';
import { WorldBotView, type Parts, type WorldBot } from '@/world/WorldBotView';

it('a nap changes the pose without changing availability or the chat target', () => {
  const bot: WorldBot = {
    id: 'pa',
    name: 'PA',
    face: seededFace('pa'),
    activity: { state: 'idle', label: 'Free', chatId: null },
  };
  const open = vi.fn();
  const warm = vi.fn();
  const parts: Parts = {};
  const view = render(
    <WorldBotView
      bot={bot}
      botById={new Map([[bot.id, bot]])}
      size={80}
      onOpen={open}
      onWarm={warm}
      register={(_, update) => {
        Object.assign(parts, update);
      }}
    />,
  );
  const button = view.getByRole('button', { name: 'PA, Free' });
  fireEvent.pointerEnter(button);
  fireEvent.focus(button);
  fireEvent.pointerDown(button);
  expect(warm).toHaveBeenCalledTimes(3);
  expect(warm).toHaveBeenCalledWith(bot);
  const face = button.querySelector('.wb-face svg')!;
  const outline = () => face.querySelector('[data-part="body"]')!.getAttribute('d');
  const standing = outline();
  expect(button.querySelector('.wb-torso')).toBeNull();
  act(() => parts.setFacing!({ flip: false, look: 'down', napping: true }));
  expect(face.getAttribute('data-state')).toBe('sleeping');
  expect(outline()).not.toBe(standing);
  expect(button.getAttribute('data-state')).toBe('idle');
  fireEvent.click(button);
  expect(open).toHaveBeenCalledWith(bot);
  act(() => parts.setFacing!({ flip: false, look: 'side', napping: false }));
  expect(face.getAttribute('data-state')).toBe('idle');
});

it.each([
  { w: 1168, h: 900 },
  { w: 390, h: 338 },
])('places bots on the Studio furniture at $w × $h', (size) => {
  const scene = roomById('studio')!;
  const plan = scene.layout(size).arrange({ work: 3, lounge: 1, nook: 1, edge: 0 });
  const laptopBottoms = plan.seats.work.map((seat) => {
    const at = scene.project(seat.x, seat.d, size);
    const drawn = scene.botSize(size) * at.scale;
    const box = scene.laptop({ ...at, py: at.py - seat.raise * drawn }, drawn, size, seat);
    return (box.top + box.height) / size.h;
  });
  expect(laptopBottoms.slice(0, 2)).toEqual([expect.closeTo(0.37, 1), expect.closeTo(0.37, 1)]);
  expect(laptopBottoms[2]).toBeGreaterThan(0.5);
  expect(plan.rows.work).toHaveLength(1);
  const seat = plan.seats.lounge[0]!;
  const at = scene.project(seat.x, seat.d, size);
  expect((at.py - seat.raise * scene.botSize(size) * at.scale) / size.h).toBeCloseTo(0.326, 3);
  expect(plan.rows.lounge).toHaveLength(0);
  expect(plan.lamp!.x).toBeCloseTo(0.81);
});

it('lights the Studio from the window or the two lamps as a bot crosses the room', () => {
  const direction = roomById('studio')!.lightDirection!;
  expect(direction(0.4, 0.81, false)).toBeGreaterThan(0);
  expect(direction(0.4, 0.81, true)).toBeLessThan(0);
  expect(direction(0.64, 0.81, true)).toBeGreaterThan(0);
  expect(direction(0.9, 0.81, true)).toBeLessThan(0);
  for (let i = 0; i < 100; i++) {
    const delta = direction(i / 100, 0.81, true) - direction((i + 1) / 100, 0.81, true);
    expect(Math.abs(delta)).toBeLessThan(0.2);
  }
});

it.each([
  [390, 338],
  [1168, 900],
])('places residents before the animation clock runs at %i by %i', (w, h) => {
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(w);
  const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(h);
  try {
    const clock = { add: () => ({ wake: vi.fn(), remove: vi.fn() }), pending: () => 0 };
    const bot: WorldBot = {
      id: 'pa',
      name: 'PA',
      face: seededFace('pa'),
      activity: { state: 'idle', label: 'Free', chatId: null },
    };
    const view = render(
      <World bots={[bot]} scene={roomById('studio')!} clock={clock} onOpen={vi.fn()} />,
    );
    expect(
      view.container.querySelector<HTMLElement>('[data-world-bot]')?.style.transform,
    ).toContain('translate3d');
  } finally {
    width.mockRestore();
    height.mockRestore();
  }
});
