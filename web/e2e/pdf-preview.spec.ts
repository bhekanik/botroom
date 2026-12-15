import { RUNG1_CONTROL_PORTS, RUNG1_PORTS } from '../playwright.config';
import { expect, test } from './fresh-bot';

test(
  'read a PDF, change pages and zoom without leaving the Library',
  { tag: '@phone' },
  async ({ page, request, freshBot }, info) => {
    test.setTimeout(45_000);
    const base = `http://127.0.0.1:${RUNG1_PORTS[info.project.name]}`;
    const control = `http://127.0.0.1:${RUNG1_CONTROL_PORTS[info.project.name]}`;
    const bot = await freshBot(base);
    const query = new URLSearchParams({ chat: bot.chatId, name: 'Travel.pdf' });
    expect((await request.post(`${control}/library/job-file?${query}`)).status()).toBe(204);
    await page.setContent('<h1>Train times</h1><h1 style="break-before:page">Bus times</h1>');
    const pdf = await page.pdf();
    let reads = 0;
    await page.route('**/api/v1/resources/artifact*/content', (route) => {
      reads++;
      return route.fulfill({ contentType: 'application/octet-stream', body: pdf });
    });
    await page.goto(`${base}/b/${bot.id}/c/${bot.chatId}?panel=library`);
    const open = page.getByRole('button', { name: 'View PDF: Travel.pdf' });
    await expect(open).toBeVisible();
    expect(reads).toBe(0);
    if (info.project.name === 'desktop-dark') await open.press('Enter');
    else await open.click();
    const dialog = page.getByRole('dialog', { name: 'Travel.pdf' });
    await expect(dialog.locator('canvas')).toBeVisible();
    await expect(dialog).toContainText('Train times');
    if (process.env.BOTROOM_PDF_SHOTS && info.project.name === 'desktop-dark') {
      for (const width of [360, 390, 768, 1440]) {
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
          await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
          await expect(dialog.locator('canvas')).toBeVisible();
          await expect
            .poll(() => dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
            .toBe(true);
          await page.screenshot({
            path: info.outputPath(`pdf-${width}-${colorScheme}.png`),
            animations: 'disabled',
          });
        }
      }
    }
    await expect(dialog.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Next page' }).click();
    await expect(dialog).toContainText('Bus times');
    await expect(dialog.getByRole('button', { name: 'Next page' })).toBeDisabled();
    const canvas = dialog.locator('canvas');
    const width = await canvas.evaluate((el) => el.clientWidth);
    await dialog.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(() => canvas.evaluate((el) => el.clientWidth)).toBeGreaterThan(width);
    const original = page.viewportSize()!;
    await page.setViewportSize(
      original.width < 600 ? { width: 844, height: 390 } : { width: 390, height: 844 },
    );
    await expect(dialog).toContainText('Bus times');
    await expect(dialog.getByRole('button', { name: 'Fit to width' })).toHaveText('125%');
    await page.setViewportSize(original);
    await dialog.getByRole('button', { name: 'Fit to width' }).click();
    await expect.poll(() => canvas.evaluate((el) => el.clientWidth)).toBe(width);
    await expect(dialog.getByRole('link', { name: 'Download PDF' })).toHaveAttribute(
      'download',
      'Travel.pdf',
    );
    if (info.project.name === 'desktop-dark') await page.keyboard.press('Escape');
    else await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(open).toBeVisible();
    if (info.project.name === 'desktop-dark') await expect(open).toBeFocused();
    expect(reads).toBe(1);
  },
);
