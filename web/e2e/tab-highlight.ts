import { expect, type Locator } from '@playwright/test';

export async function expectTabHighlight(tabs: Locator, name: string) {
  const active = tabs.getByRole('tab', { name, selected: true });
  const highlight = tabs.locator('[data-slot="tabs-indicator"]');
  await expect(active).toBeVisible();
  await expect(highlight).toBeVisible();
  await expect(highlight).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect
    .poll(async () => {
      const [tab, mark] = await Promise.all([active.boundingBox(), highlight.boundingBox()]);
      if (!tab || !mark) return Infinity;
      return Math.max(
        Math.abs(tab.x - mark.x),
        Math.abs(tab.width - mark.width),
        Math.abs(tab.y + tab.height / 2 - mark.y - mark.height / 2),
      );
    })
    .toBeLessThan(1);
}
