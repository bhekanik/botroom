import { expect, test } from '@playwright/test';
import { DELETEBOT_PORT } from '../playwright.config';

test.use({ baseURL: `http://127.0.0.1:${DELETEBOT_PORT}` });

test('seeing a reply clears its bot’s unread dot and leaves another bot unread', async ({
  page,
}) => {
  await page.goto('/');
  const headers = { origin: new URL(page.url()).origin };
  const make = async (name: string) => {
    const create = await page.request.post('/api/v1/bots', { headers, data: { name } });
    expect(create.status()).toBe(201);
    const { id } = (await create.json()).data;
    const desk = await page.request.post('/api/v1/desks', { headers, data: { botId: id } });
    const { chatId } = (await desk.json()).data;
    const sent = await page.request.post(`/api/v1/chats/${chatId}/messages`, {
      headers,
      data: { operationId: crypto.randomUUID(), text: 'Say hello.' },
    });
    expect(sent.status()).toBe(202);
    return id;
  };
  const name = 'Unread first';
  const other = 'Unread second';
  await make(name);
  await make(other);
  const row = (s: string) => page.locator('[data-bot-row]').filter({ hasText: s });
  const dot = (s: string) => row(s).getByRole('img', { name: 'New reply' });
  await expect(dot(name)).toBeVisible();
  await expect(dot(other)).toBeVisible();
  let attempts = 0;
  await page.route('**/api/v1/attention/receipts', async (route) => {
    if (++attempts === 1)
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    else await route.continue();
  });
  await row(name).click();
  await expect(page.getByRole('article', { name: name + ' said' }).last()).toBeVisible();
  await expect(dot(name)).toHaveCount(0);
  await expect(dot(other)).toBeVisible();
  expect(attempts).toBeGreaterThan(1);
});
