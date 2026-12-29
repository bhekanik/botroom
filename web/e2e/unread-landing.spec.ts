import { expect, test, type Page } from '@playwright/test';
import { DELETEBOT_PORT } from '../playwright.config';

test.use({ baseURL: `http://127.0.0.1:${DELETEBOT_PORT}` });

const REPLIES = 4;
const tall = (turn: number) =>
  Array.from({ length: 24 }, (_, line) => `Turn ${turn}, line ${line + 1}.`).join('\n\n');

const unreadOf = async (page: Page, chatId: string) => {
  const response = await page.request.get(`/api/v1/attention?chat=${chatId}`);
  const { data } = await response.json();
  return data.chats.find((chat: { chatId: string }) => chat.chatId === chatId)?.unread ?? 0;
};

test('a conversation with unread replies opens at the latest one and offers the earlier ones', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto('/');
  const headers = { origin: new URL(page.url()).origin };
  const name = 'Unread landing';
  const created = await page.request.post('/api/v1/bots', { headers, data: { name } });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()).data;
  const desk = await page.request.post('/api/v1/desks', { headers, data: { botId: id } });
  const { chatId } = (await desk.json()).data;
  for (let turn = 1; turn <= REPLIES; turn++) {
    const sent = await page.request.post(`/api/v1/chats/${chatId}/messages`, {
      headers,
      data: { operationId: crypto.randomUUID(), text: tall(turn) },
    });
    expect(sent.status()).toBe(202);
    await expect.poll(() => unreadOf(page, chatId), { timeout: 12_000 }).toBe(turn);
  }

  const landing = await page.evaluateHandle(() => {
    const first = { gap: -1 };
    const sample = () => {
      const list = document.getElementById('transcript');
      if (!list?.querySelector('[data-row-key] [data-message]')) {
        requestAnimationFrame(sample);
        return;
      }
      first.gap = Math.round(list.scrollHeight - list.clientHeight - list.scrollTop);
    };
    requestAnimationFrame(sample);
    return first;
  });
  await page.locator('[data-bot-row]').filter({ hasText: name }).click();
  const latest = page.getByRole('article', { name: `${name} said` }).last();
  await expect(latest).toBeInViewport();
  await expect.poll(() => landing.jsonValue()).toEqual({ gap: 0 });
  const pill = page.locator('[data-earlier-unread]');
  await expect(pill).toHaveText(`${REPLIES - 1} earlier unread messages`);
  await expect(page.getByText('New messages', { exact: true })).not.toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('latest.png') });

  await pill.click();
  await expect(page.getByText('New messages', { exact: true })).toBeInViewport();
  await expect(pill).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('earlier.png') });

  await expect.poll(() => unreadOf(page, chatId)).toBe(0);
  await expect(page.getByText('New messages', { exact: true })).toBeInViewport();
  await page.goto('/');
  const row = page.locator('[data-bot-row]').filter({ hasText: name });
  await expect(row).toBeVisible();
  await expect(row.getByRole('img', { name: 'New reply' })).toHaveCount(0);
  await row.click();
  await expect(latest).toBeInViewport();
  await expect(pill).toHaveCount(0);
});

test('@phone a reopened conversation shows its earlier unread count while chat refresh is held', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto('/');
  const headers = { origin: new URL(page.url()).origin };
  const name = 'Unread held refresh';
  const created = await page.request.post('/api/v1/bots', { headers, data: { name } });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()).data;
  const desk = await page.request.post('/api/v1/desks', { headers, data: { botId: id } });
  const { chatId } = (await desk.json()).data;

  const row = page.locator('[data-bot-row]').filter({ hasText: name });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/b/${id}`));
  const home = page.getByRole('button', { name: 'Home' });
  if (await home.isVisible()) await home.click();
  else await page.getByRole('link', { name: 'Back to bots' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(row).toBeVisible();

  let holdActive = true;
  let heldCount = 0;
  let releaseHold: (() => void) | null = null;
  const heldGate = new Promise<void>((resolve) => {
    releaseHold = resolve;
  });
  await page.route(`**/api/v1/workspace?chat=${chatId}*`, async (route) => {
    if (holdActive) {
      heldCount += 1;
      await heldGate;
    }
    try {
      await route.continue();
    } catch {}
  });

  try {
    for (let turn = 1; turn <= REPLIES; turn++) {
      const sent = await page.request.post(`/api/v1/chats/${chatId}/messages`, {
        headers,
        data: { operationId: crypto.randomUUID(), text: tall(turn) },
      });
      expect(sent.status()).toBe(202);
      await expect.poll(() => unreadOf(page, chatId), { timeout: 12_000 }).toBe(turn);
    }

    await expect(row.getByRole('img', { name: 'New reply' })).toBeVisible();
    await row.click();

    const latest = page.getByRole('article', { name: `${name} said` }).last();
    await expect(latest).toBeInViewport();
    const pill = page.locator('[data-earlier-unread]');
    await expect(pill).toHaveText(`${REPLIES - 1} earlier unread messages`);
    expect(heldCount).toBeGreaterThan(0);
  } finally {
    holdActive = false;
    releaseHold?.();
    await page.unroute(`**/api/v1/workspace?chat=${chatId}*`);
  }
});
