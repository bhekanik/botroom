import { expect, test, type Page } from '@playwright/test';
import { DELETEBOT_PORT } from '../playwright.config';

test.use({ baseURL: `http://127.0.0.1:${DELETEBOT_PORT}` });

async function newBot(page: Page, headers: { origin: string }, name: string) {
  const created = await page.request.post('/api/v1/bots', { headers, data: { name } });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()).data;
  const desk = await page.request.post('/api/v1/desks', { headers, data: { botId: id } });
  return (await desk.json()).data.chatId as string;
}

test('a reply that arrived while another bot was open is on screen before the chat reads anything', async ({
  page,
}, testInfo) => {
  test.setTimeout(45_000);
  await page.goto('/');
  const headers = { origin: new URL(page.url()).origin };
  const away = `Away bot ${testInfo.retry}`;
  const open = `Open bot ${testInfo.retry}`;
  const chatId = await newBot(page, headers, away);
  await newBot(page, headers, open);
  const row = (name: string) => page.locator('[data-bot-row]').filter({ hasText: name });

  await row(away).click();
  await expect(page).toHaveURL(new RegExp(chatId));
  await row(open).click();
  await expect(page).not.toHaveURL(new RegExp(chatId));

  const sent = await page.request.post(`/api/v1/chats/${chatId}/messages`, {
    headers,
    data: { operationId: crypto.randomUUID(), text: 'Said while away' },
  });
  expect(sent.status()).toBe(202);
  await expect
    .poll(
      async () => {
        const answer = await page.request.get(`/api/v1/attention?chat=${chatId}`);
        const { data } = await answer.json();
        return data.chats.find((chat: { chatId: string }) => chat.chatId === chatId)?.unread ?? 0;
      },
      { timeout: 12_000 },
    )
    .toBe(1);
  await page.waitForTimeout(1500);

  await page.route(/\/api\/v1\/(workspace|chats\/[^/]+\/transcript)/, () => {});
  await row(away).click();
  await expect(page.getByRole('article', { name: away + ' said' }).last()).toBeInViewport();
  await expect(page.getByText('Said while away').last()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('opened.png') });
});
