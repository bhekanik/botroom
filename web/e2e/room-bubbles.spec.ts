import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

test.use({ reducedMotion: 'reduce' });

const pinStyles = (page: Page, css: string) =>
  page.evaluate((text) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, css);

test(
  'room speech bubbles adapt when text grows and shrinks',
  { tag: '@phone' },
  async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/api/v1/workspace*', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const body = await response.json();
      if (Array.isArray(body.data?.bots)) {
        body.data.bots = body.data.bots.filter((bot: { name: string }) => bot.name === 'ButlerBot');
      }
      await route.fulfill({ response, json: body });
    });
    await page.goto('/');
    const full = page.locator('button.wbb--speech[data-mode="full"]');
    await expect(full.first()).toBeVisible();
    const boxes = page.locator('button.wbb--speech .wbb-box');
    await boxes.evaluateAll((elements) => {
      for (const element of elements)
        if (element instanceof HTMLElement) element.style.fontSize = '64px';
    });
    await expect(full).toHaveCount(0);
    await expect(page.locator('button.wbb--speech[data-mode="mini"]').first()).toBeVisible();
    await boxes.evaluateAll((elements) => {
      for (const element of elements)
        if (element instanceof HTMLElement) element.style.removeProperty('font-size');
    });
    await expect(full.first()).toBeVisible();
    await page.unrouteAll({ behavior: 'wait' });
  },
);

test.describe('room touch controls', () => {
  test.use({ hasTouch: true });

  test(
    'both lamps toggle the room lights by touch and keyboard',
    { tag: '@phone' },
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/');
      const room = page.locator('[data-room][data-lights]');
      const initial = await room.getAttribute('data-lights');
      if (initial !== 'on' && initial !== 'off') throw new Error('Room light state is missing');
      const toggled = initial === 'on' ? 'off' : 'on';
      for (const name of ['Toggle pendant light', 'Toggle floor lamp']) {
        const lamp = room.getByRole('button', { name });
        await lamp.tap();
        await expect(room).toHaveAttribute('data-lights', toggled);
        await lamp.press('Space');
        await expect(room).toHaveAttribute('data-lights', initial);
      }
    },
  );

  test(
    'a tap beside the lamp stem reaches the bot behind it',
    { tag: '@phone' },
    async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 720 });
      await page.addInitScript(() => window.sessionStorage.setItem('botroom.home.room', 'lounge'));
      await page.goto('/');
      const lamp = page.getByRole('button', { name: 'Toggle floor lamp' });
      const bot = page.locator('.wb[data-placed][aria-label^="BudgetBot,"]');
      const place = await bot.evaluate((button) => getComputedStyle(button).transform);
      await pinStyles(
        page,
        `
          .wb[aria-label^="BudgetBot,"] { transform: ${place} !important; z-index: 10000 !important; }
          .wb[aria-label^="BudgetBot,"] .wb-body { --rise: 65% !important; transform: none !important; }
        `,
      );
      const face = await bot.locator('.wb-face svg').boundingBox();
      if (!face) throw new Error('Missing BudgetBot face');
      const x = Math.round(face.x + face.width / 2);
      const y = Math.round(face.y + face.height / 2);
      await lamp.evaluate(
        (button, { x, y }) => {
          const box = button.getBoundingClientRect();
          button.style.zIndex = '10001';
          button.style.transform = `translate(${x - box.left - 2}px, ${y - box.top - box.height * 0.75}px)`;
        },
        { x, y },
      );
      const target = await bot.evaluate(
        (button, { x, y }) => document.elementFromPoint(x, y)?.closest('button') === button,
        { x, y },
      );
      expect(target).toBe(true);
      await page.touchscreen.tap(x, y);
      await expect(page.getByLabel('Message BudgetBot', { exact: true })).toBeVisible();
    },
  );

  for (const [part, x, y, expected] of [
    ['painted head', 97, 172, 'Job Finder'],
    ['transparent corner', 98, 160, 'AccountantBot'],
  ] as const) {
    test(`tapping the ${part} opens ${expected}`, { tag: '@phone' }, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto('/');
      for (const [name, transform, layer] of [
        ['AccountantBot', 'translate(83.8px, 133.1px) scale(.808)', '10000'],
        ['Job Finder', 'translate(80px, 175px)', '10001'],
      ] as const) {
        const bot = page.locator(`.wb[data-placed][aria-label^="${name},"]`);
        await expect(bot).toBeVisible();
        await pinStyles(
          page,
          `
            .wb[aria-label^="${name},"] { transform: ${transform} !important; z-index: ${layer} !important; }
            .wb[aria-label^="${name},"] .wb-body { --rise: 65% !important; transform: none !important; }
          `,
        );
        await bot.evaluate((button) =>
          Promise.all(button.getAnimations().map((animation) => animation.finished)),
        );
      }
      const front = page.locator('.wb[aria-label^="Job Finder,"]');
      const face = front.locator('.wb-face svg');
      const hit = await face.evaluate(
        (svg, { x, y }) => {
          const box = svg.getBoundingClientRect();
          const body = svg.querySelector<SVGPathElement>('path[data-part="body"]');
          const matrix = body?.getScreenCTM();
          if (!body || !matrix) throw new Error('Missing bot shape');
          const target = document.elementFromPoint(x, y)?.closest('button[data-world-bot]');
          return {
            bot: target?.getAttribute('aria-label')?.split(',')[0],
            inside: x > box.left && x < box.right && y > box.top && y < box.bottom,
            painted: body.isPointInFill(new DOMPoint(x, y).matrixTransform(matrix.inverse())),
          };
        },
        { x, y },
      );
      expect(hit).toEqual({ bot: expected, inside: true, painted: part === 'painted head' });
      await page.touchscreen.tap(x, y);
      await expect(page.getByLabel(`Message ${expected}`, { exact: true })).toBeVisible();
    });
  }
});
