import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fresh-bot';
import { PAGES_PORT } from '../playwright.config';

test('a bot publishes a page: the row opens it under the bar, the Library lists it, and Delete removes it', async ({
  page,
  context,
  freshBot,
}) => {
  test.setTimeout(45_000);
  const BASE = `http://botroom.localhost:${PAGES_PORT}`;
  const PAGE_URL = new RegExp(`^http://[a-f0-9]{32}\\.pages\\.botroom\\.localhost:${PAGES_PORT}/$`);
  await page.context().clearCookies();
  const bot = await freshBot(BASE, { prefix: 'PA' });
  await page.goto(`${BASE}/b/${bot.id}/c/${bot.chatId}`);
  const field = page.getByLabel(/^Message PA/);
  await field.fill('Make me a laptop page');
  await field.press('Enter');

  const row = page.locator('[data-page-row="live"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText('Three laptops compared');
  await expect(row).toHaveAttribute('href', PAGE_URL);
  await expect(row).toHaveAttribute('rel', 'noopener noreferrer');

  await page.goto(`${BASE}/b/${bot.id}/c/${bot.chatId}?panel=library`);
  const group = page.locator('section[aria-label="Pages"]');
  await expect(group).toContainText('Three laptops compared');
  await expect(group).toContainText(/Only you · Expires/);

  await page.goto(`${BASE}/b/${bot.id}/c/${bot.chatId}`);
  const popupPromise = context.waitForEvent('page');
  await page.locator('[data-page-row="live"]').click();
  const popup = await popupPromise;
  await expect(
    popup.getByRole('heading', { name: 'Three laptops compared', level: 1 }),
  ).toBeVisible();
  const bar = popup.getByRole('banner');
  await expect(bar).toContainText(/v1/);
  await expect(bar).toContainText(/Expires/);
  expect(new URL(popup.url()).host).toBe(`${new URL(popup.url()).hostname}:${PAGES_PORT}`);
  const frame = popup.locator('#frame');
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(
    popup.frameLocator('#frame').getByRole('heading', { name: 'Three laptops compared' }),
  ).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page: popup })
        .exclude('#frame')
        .withTags(['wcag2a', 'wcag2aa'])
        .analyze()
    ).violations,
  ).toEqual([]);

  await popup.getByRole('button', { name: 'Page actions' }).click();
  const deletePage = popup.getByRole('menuitem', { name: 'Delete page…' });
  await expect(async () => {
    await deletePage.hover();
    await expect(deletePage).toBeFocused({ timeout: 500 });
  }, 'the pointer reaches the menu, not the page frame under it').toPass();
  await deletePage.click();
  const dialog = popup.getByRole('alertdialog');
  await expect(dialog).toContainText('This page was deleted');
  await dialog.getByRole('button', { name: 'Delete page' }).click();
  await expect(popup.getByText('This page was deleted.')).toBeVisible();

  await page.goto(`${BASE}/b/${bot.id}/c/${bot.chatId}?panel=library`);
  await expect(
    page.getByRole('button', { name: /^Message PA/ }).or(page.getByLabel(/^Message PA/)),
  ).toBeVisible();
  await expect(page.locator('section[aria-label="Pages"]')).toHaveCount(0);
  await popup.close();
});
