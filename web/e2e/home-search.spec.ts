import { expect, test } from '@playwright/test';

test.use({ hasTouch: true });

for (const [width, height] of [
  [320, 568],
  [390, 844],
  [430, 932],
] as const) {
  test(
    `phone Home keeps Search within reach of the right thumb at ${width} px`,
    { tag: '@phone' },
    async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      const home = page.getByRole('main', { name: 'Bots' });
      const search = home.getByRole('button', { name: 'Search bots and actions' });
      let right = 0;
      for (const button of [
        home.getByRole('button', { name: /Account and more/ }),
        home.getByRole('button', { name: 'New bot or group' }),
        home.getByRole('button', { name: 'Bot list menu' }),
        search,
      ]) {
        await expect(button).toBeVisible();
        const box = await button.evaluate(
          (element) => element.getBoundingClientRect().toJSON() as DOMRect,
        );
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.left).toBeGreaterThanOrEqual(right);
        expect(box.bottom).toBeLessThanOrEqual(height);
        expect(box.top).toBeGreaterThan((height * 2) / 3);
        if (button === search) expect(box.left + box.width / 2).toBeGreaterThan((width * 2) / 3);
        right = box.right;
      }
      expect(right).toBeLessThanOrEqual(width);
      await search.tap();
      const dialog = page.getByRole('dialog', { name: 'Search Botroom' });
      const field = dialog.getByRole('combobox');
      await expect(field).toBeFocused();
      await expect(field).toHaveCSS('font-size', '16px');
      await expect
        .poll(() => field.evaluate((el) => el.getBoundingClientRect().height))
        .toBeGreaterThanOrEqual(44);
      if (width !== 320) return;
      await page.evaluate(() => {
        const view = window.visualViewport!;
        Object.defineProperty(view, 'height', { value: 303, configurable: true });
        view.dispatchEvent(new Event('resize'));
      });
      await expect
        .poll(() => dialog.evaluate((el) => el.getBoundingClientRect().bottom))
        .toBeLessThanOrEqual(303);
      await page.keyboard.type('DevBot');
      const result = dialog.getByRole('option', { name: /^DevBot/ });
      await expect(result).toBeVisible();
      await expect
        .poll(() => result.evaluate((el) => el.getBoundingClientRect().height))
        .toBeGreaterThanOrEqual(44);
      await result.tap();
      await expect(page.getByLabel('Message DevBot')).toBeVisible();
    },
  );
}
