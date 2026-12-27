import { expect, test } from '@playwright/test';
import { DELETEBOT_PORT } from '../playwright.config';

test.use({ baseURL: `http://127.0.0.1:${DELETEBOT_PORT}` });

test('seeing a reply clears its bot’s unread dot and leaves another bot unread', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  const headers = { origin: new URL(page.url()).origin };
  const make = async (name: string) => {
    const create = await page.request.post('/api/v1/bots', { headers, data: { name } });
    expect(create.status()).toBe(201);
    const { id } = (await create.json()).data;
    const desk = await page.request.post('/api/v1/desks', { headers, data: { botId: id } });
    const { chatId } = (await desk.json()).data;
    const operationId = crypto.randomUUID();
    const sent = await page.request.post(`/api/v1/chats/${chatId}/messages`, {
      headers,
      data: { operationId, text: 'Say hello.' },
    });
    expect(sent.status()).toBe(202);
    return operationId;
  };
  const replied = async (operationId: string) => {
    for (;;) {
      const read = await page.request.get(`/api/v1/operations/${operationId}`, { headers });
      expect(read.status()).toBe(200);
      const { execution } = (await read.json()).data;
      if (execution === 'succeeded') return;
      expect(['queued', 'running']).toContain(execution);
      await page.waitForTimeout(100);
    }
  };
  const name = `Unread first ${testInfo.retry}`;
  const other = `Unread second ${testInfo.retry}`;
  const operations = [await make(name), await make(other)];
  await Promise.all(operations.map(replied));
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
  await expect.poll(() => attempts).toBeGreaterThan(1);
  await row(other).click();
  await expect(page.getByRole('article', { name: other + ' said' }).last()).toBeVisible();
  await expect(dot(name)).toHaveCount(0);
});
