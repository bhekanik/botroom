import { expect, test, type Page } from '@playwright/test';
import { LIVE_CONTROL_PORT, LIVE_PORT } from '../playwright.config';

const CONTROL = `http://127.0.0.1:${LIVE_CONTROL_PORT}`;
test.use({ baseURL: `http://127.0.0.1:${LIVE_PORT}` });

function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      !/ERR_CONNECTION_REFUSED|Failed to load resource/.test(message.text())
    )
      problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  void page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) =>
      console.error(`CSP violation: ${event.violatedDirective} ${event.blockedURI}`),
    );
  });
  return problems;
}
const live = (page: Page) =>
  expect(page.locator('[data-live]')).toHaveAttribute('data-live', 'live');

test('an outage shows "Reconnecting…" and recovers without a reload', async ({ page, request }) => {
  const problems = watch(page);
  await page.goto('/');
  await live(page);
  await expect(page.getByRole('region', { name: 'Home: your bots' })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __sameDocument: boolean }).__sameDocument = true;
  });
  try {
    expect((await request.post(`${CONTROL}/outage`)).ok()).toBe(true);
    await expect(page.locator('[data-connection-bar]')).toContainText('Reconnecting…');
    await expect(page.locator('[data-live]')).toHaveAttribute('data-live', 'down');
    await page.waitForTimeout(1_600);
  } finally {
    expect((await request.post(`${CONTROL}/restore`)).ok()).toBe(true);
  }
  await expect(page.locator('[data-live]')).toHaveAttribute('data-live', 'live', {
    timeout: 20_000,
  });
  await expect(page.locator('[data-connection-bar]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Search bots and actions' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument),
  ).toBe(true);
  expect(problems).toEqual([]);
});
