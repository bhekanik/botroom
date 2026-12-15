import { expect, test, type Page } from '@playwright/test';

test.use({ reducedMotion: 'reduce' });

const rosterPath = '**/api/v1/bots/*/roster';

test.beforeEach(async ({ page }, testInfo) => {
  const phone = testInfo.project.use.isMobile;
  await page.setViewportSize(phone ? { width: 568, height: 320 } : { width: 1024, height: 510 });
  await page.route(rosterPath, async (route) => {
    const request = route.request();
    const botId = new URL(request.url()).pathname.split('/').at(-2);
    const { pinned, expectedRevision } = request.postDataJSON();
    await route.fulfill({
      json: {
        data: { botId, pinned, pinOrder: pinned ? 0 : null, revision: expectedRevision + 1 },
        meta: { requestId: 'keyboard-pin', contractVersion: '1' },
      },
    });
  });
  await page.goto('/');
});

async function focusMenu(page: Page) {
  const row = page.locator('[data-bot-row]').filter({ hasText: 'BudgetBot' });
  const more = page.getByRole('button', { name: 'More for BudgetBot' });
  await row.focus();
  await page.keyboard.press('ArrowRight');
  await expect(more).toBeFocused();
  return { row, more };
}

test(
  'keyboard focus follows a bot after pinning and unpinning',
  { tag: '@phone' },
  async ({ page }) => {
    const { row, more } = await focusMenu(page);
    for (const name of ['Pin to top', 'Unpin']) {
      await page.keyboard.press('Enter');
      const action = page.getByRole('menuitem', { name });
      await expect(action).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(row).toHaveAccessibleName(
        name === 'Unpin' ? /^BudgetBot(?!.*Pinned)/ : /^BudgetBot.*Pinned/,
      );
      await expect(more).toBeFocused();
      await expect(more).toBeInViewport({ ratio: 0.99 });
      await expect(row).toBeInViewport({ ratio: 0.99 });
    }
  },
);

test(
  'a failed keyboard pin keeps the retry in view and returns focus on retry',
  { tag: '@phone' },
  async ({ page }) => {
    const { row, more } = await focusMenu(page);
    await page.route(
      rosterPath,
      async (route) => {
        await expect(row).toHaveAccessibleName(/^BudgetBot.*Pinned/);
        await expect(more).toBeFocused();
        await route.abort('connectionfailed');
      },
      { times: 1 },
    );
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Pin to top' })).toBeFocused();
    await page.keyboard.press('Enter');
    const retry = page.getByRole('alert').getByRole('button', { name: 'Try again' });
    await expect(retry).toBeInViewport({ ratio: 0.99 });
    await expect(more).toBeFocused();
    await expect(more).toBeInViewport({ ratio: 0.99 });
    await page.keyboard.press('Tab');
    await expect(retry).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(retry).toBeHidden();
    await expect(row).toHaveAccessibleName(/^BudgetBot.*Pinned/);
    await expect(more).toBeFocused();
    await expect(more).toBeInViewport({ ratio: 0.99 });
  },
);
