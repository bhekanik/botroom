import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { DELETEBOT_PORT } from '../playwright.config';
import { workspace } from './workspace';

test.use({ baseURL: `http://127.0.0.1:${DELETEBOT_PORT}` });

function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  void page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) =>
      console.error(`CSP violation: ${event.violatedDirective} ${event.blockedURI}`),
    );
  });
  return problems;
}

async function makeBot(page: Page, name: string): Promise<string> {
  await page.goto('/');
  const response = await page.request.post('/api/v1/bots', {
    data: { name, instructions: 'Throwaway for the delete journey.' },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(response.status()).toBe(201);
  await page.goto('/');
  return ((await response.json()) as { data: { id: string } }).data.id;
}

async function openDelete(page: Page, botId: string, name: string) {
  await page.goto(`/b/${botId}?panel=details`);
  const panel = page
    .locator('[data-bot-panel]')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
  await panel.getByRole('button', { name: /Delete this bot/ }).click();
  const dialog = page.getByRole('alertdialog', { name: `Delete “${name}”?` });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('the dialog offers a copy first, keeps Delete disabled until the exact name, and deleting returns to the room without the bot', async ({
  page,
}, info) => {
  const problems = watch(page);
  const name = `Throwaway ${info.project.name}`;
  const botId = await makeBot(page, name);
  await expect(page.locator('[data-bot-row]', { hasText: name })).toHaveCount(1);
  const dialog = await openDelete(page, botId, name);

  const copy = dialog.getByRole('button', { name: 'Download a copy first' });
  const field = dialog.getByLabel(new RegExp(`Type ${name} to delete it`));
  const remove = dialog.getByRole('button', { name: 'Delete bot' });
  await expect(remove).toBeDisabled();

  const download = page.waitForEvent('download');
  await copy.click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(`${name.replace(/ /g, '-')}.md`);
  expect(await readFile(await file.path(), 'utf8')).toMatch(new RegExp(`^# ${name}\n`));
  await expect(dialog.getByText(`Copy saved as ${name.replace(/ /g, '-')}.md.`)).toBeVisible();
  await expect(remove).toBeDisabled();

  for (const wrong of [name.toLowerCase(), `${name} x`, 'Throw']) {
    await field.fill(wrong);
    await expect(remove).toBeDisabled();
  }
  await field.fill(name);
  await expect(remove).toBeEnabled();

  await page.route(
    `**/api/v1/bots/${botId}/delete`,
    (route) =>
      route.fulfill({
        status: 502,
        json: {
          error: {
            code: 'unavailable',
            message:
              'Couldn’t remove its computers, so nothing was deleted. Try again in a moment.',
          },
        },
      }),
    { times: 1 },
  );
  await remove.click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Couldn’t remove its computers, so nothing was deleted. Try again in a moment.',
  );
  await expect(field).toHaveValue(name);
  await expect(remove).toBeEnabled();
  await expect(page.locator('[data-bot-row]', { hasText: name })).toHaveCount(1);

  const sent = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === `/api/v1/bots/${botId}/delete` &&
      request.method() === 'POST',
  );
  await remove.click();
  expect((await sent).postDataJSON()).toEqual({ confirmName: name });
  await expect(page).toHaveURL((url) => url.pathname === '/');
  await expect(dialog).toBeHidden();
  await expect(page.locator('[data-bot-row]', { hasText: name })).toHaveCount(0);
  const state = await workspace<{ bots: { id: string }[] }>(page);
  expect(state.bots.some((bot) => bot.id === botId)).toBe(false);
  expect(
    problems.filter((problem) => !/status of 502/.test(problem)),
    'only the 502 this journey provokes',
  ).toEqual([]);
});
