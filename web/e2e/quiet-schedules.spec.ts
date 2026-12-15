import { test, expect } from './fresh-bot';
import { SCHEDULES_PORT } from '../playwright.config';

test.use({ baseURL: `http://127.0.0.1:${SCHEDULES_PORT}` });

test('a due schedule posts one bot result and never a message from the person', async ({
  page,
  freshBot,
  baseURL,
}) => {
  if (!baseURL) throw new Error('The fixture origin is required.');
  const origin = baseURL;
  const bot = await freshBot(origin, { prefix: 'Schedule colleague' });
  await page.goto(`/b/${bot.id}/c/${bot.chatId}`);
  const ownWords = 'Scheduled task (existing permissions only):\nThis is my own wording.';
  const composer = page.getByRole('textbox', { name: 'Message' });
  await composer.fill(ownWords);
  await composer.press('Enter');
  await expect(
    page.locator('[data-message]').filter({ hasText: 'This is my own wording.' }),
  ).toHaveCount(1);
  const response = await page.request.post(`${origin}/api/v1/chats/${bot.chatId}/schedules`, {
    headers: { origin },
    data: {
      prompt: 'Quiet schedule report fixture',
      spec: { type: 'once', at: new Date(Date.now() + 1000).toISOString() },
      confirmed: true,
      requestId: crypto.randomUUID(),
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  await expect(
    page.locator('[data-message]').filter({ hasText: 'The report is ready for your review.' }),
  ).toBeVisible({ timeout: 15000 });
  await expect(
    page.locator('[data-message]').filter({ hasText: 'Quiet schedule report fixture' }),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-message]').filter({ hasText: 'The report is ready for your review.' }),
  ).toHaveCount(1);
  await expect(
    page.locator('[data-message]').filter({ hasText: 'This is my own wording.' }),
  ).toHaveCount(1);
});
