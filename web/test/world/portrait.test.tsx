import { render, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { BODIES, BotFace, COLORS, EYE_STYLES, type FaceSpec } from '@/faces';
import { BODY_RING_POINTS } from '@/faces/engine/bodies';
import { residentBuild } from '@/world/resident-build';

it('keeps the portrait upper contour, pigment and eyes in the room at the same gaze', async () => {
  const { container } = render(
    <>
      {BODIES.map((body, index) => {
        const face: FaceSpec = {
          v: 1,
          body,
          color: COLORS[index % COLORS.length]!,
          eyes: EYE_STYLES[index % EYE_STYLES.length]!,
          eyeScale: index % 2 ? 0.8 : 1.25,
        };
        return (
          <div key={body}>
            <BotFace face={face} state="idle" size={32} paused />
            <BotFace face={face} state="idle" size={80} paused room={{ rise: 0.65, width: 0.66 }} />
          </div>
        );
      })}
    </>,
  );
  await waitFor(() => {
    expect(container.querySelectorAll('g[clip-path] path[d]')).toHaveLength(BODIES.length * 4);
  });
  for (const pair of container.children) {
    const portrait = pair.children[0]!;
    const resident = pair.children[1]!;
    const geometry = (svg: Element) => ({
      upperContour: svg
        .querySelector('[data-part="body"]')!
        .getAttribute('d')!
        .split('C')
        .slice(BODY_RING_POINTS / 2 + 1, -1),
      pigment: svg.querySelectorAll('stop')[1]!.getAttribute('stop-color'),
      eyes: [...svg.querySelectorAll('g[clip-path] path')].map((eye) => [
        eye.getAttribute('d'),
        eye.getAttribute('fill'),
        eye.parentElement!.getAttribute('transform'),
      ]),
    });
    const outline = resident.querySelector('[data-part="body"]')!.getAttribute('d')!;
    expect(outline).toMatch(/^M[^MZ]+Z$/);
    expect(outline).not.toBe(portrait.querySelector('[data-part="body"]')!.getAttribute('d'));
    expect(resident.querySelector('clipPath path')!.getAttribute('d')).toBe(outline);
    expect(geometry(resident)).toEqual(geometry(portrait));
    expect(resident.querySelector('g[clip-path] rect')).toBeNull();
  }
});

it('keeps the same build for a bot and varies height and width independently', () => {
  const builds = Array.from({ length: 100 }, (_, i) => residentBuild(`cast-${i}`));
  expect(residentBuild('cast-0')).toEqual(builds[0]);
  const heights = builds.map(({ rise }) => rise + 0.78);
  expect(Math.max(...heights) / Math.min(...heights)).toBeGreaterThanOrEqual(1.25);
  const peers = builds.filter(({ rise }) => rise === builds[0]!.rise);
  expect(new Set(peers.map(({ width }) => width)).size).toBeGreaterThan(1);
});
