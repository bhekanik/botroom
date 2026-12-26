import { expect, test, type MakeBot } from './fresh-bot';
import type { Page, Route } from '@playwright/test';
import { RETRY_PORT } from '../playwright.config';

const BASE = `http://127.0.0.1:${RETRY_PORT}`;
const ANSWER = /I’ll take it from here/;
const RAW = 'Internal error: the fixture broke on purpose';

const broken = (route: Route) =>
  route.fulfill({ status: 500, json: { error: { code: 'internal', message: RAW } } });

async function open(page: Page, freshBot: MakeBot) {
  const bot = await freshBot(BASE, {
    prefix: 'Researcher',
    model: { provider: 'openai', model: 'gpt-5.5' },
  });
  const url = `${BASE}/b/${bot.id}/c/${bot.chatId}`;
  await page.goto(url);
  await expect(page.getByLabel(/^Message Researcher/)).toBeVisible();
  return { bot, url };
}
async function send(page: Page, text: string) {
  await page.getByLabel(/^Message Researcher/).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

test('a retry the server refuses says so in plain words, and the next try answers', async ({
  page,
  freshBot,
}) => {
  await open(page, freshBot);
  const main = page.locator('#main');
  await send(page, 'Flaky plan');
  const retry = main.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeEnabled({ timeout: 20_000 });
  await page.route('**/retry', broken);
  await retry.click();
  await expect(main.getByText(/^Couldn’t retry\. Something went wrong/)).toBeVisible();
  await expect(main.getByText(RAW)).toHaveCount(0);
  await page.unroute('**/retry');
  await retry.click();
  await expect(main.getByText(ANSWER)).toBeVisible({ timeout: 20_000 });
  await expect(main.getByText('Flaky plan', { exact: true })).toHaveCount(1);
});

test('a message whose answer is lost settles by itself and is never sent twice', async ({
  page,
  freshBot,
}) => {
  await open(page, freshBot);
  const main = page.locator('#main');
  await page.route('**/messages', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.fetch();
    return route.abort();
  });
  await send(page, 'Remember the bread');
  await expect(main.getByText(ANSWER)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel(/^Message Researcher/)).toHaveValue('');
  await expect(main.getByText(/last message/)).toHaveCount(0);
  await expect(main.getByText('Remember the bread', { exact: true })).toHaveCount(1);
});

test('a refresh that fails keeps the chat and the draft, says it may be out of date, and catches up', async ({
  page,
  freshBot,
}) => {
  const { bot } = await open(page, freshBot);
  const main = page.locator('#main');
  await send(page, 'Hello there');
  await expect(main.getByText(ANSWER)).toBeVisible({ timeout: 20_000 });
  await page.getByLabel(/^Message Researcher/).fill('Half written');
  await page.route('**/api/v1/workspace**', broken);
  await page.request.post(`${BASE}/api/v1/chats/${bot.chatId}/messages`, {
    data: { operationId: crypto.randomUUID(), text: 'From my phone', attachmentIds: [] },
    headers: { origin: BASE },
  });
  await expect(main.getByText(/couldn’t load the latest/)).toBeVisible({ timeout: 20_000 });
  await expect(main.getByText('Hello there', { exact: true })).toBeVisible();
  await page.unroute('**/api/v1/workspace**');
  await expect(main.getByText(/couldn’t load the latest/)).toHaveCount(0, { timeout: 20_000 });
  await expect(main.getByText('From my phone', { exact: true })).toHaveCount(1);
  await expect(page.getByLabel(/^Message Researcher/)).toHaveValue('Half written');
});

test('a conversation that does not load offers a way on, asks a few times at most, and then opens', async ({
  page,
  freshBot,
}) => {
  const { url } = await open(page, freshBot);
  await page.goto('about:blank');
  let reads = 0;
  await page.route('**/api/v1/workspace**', (route) => {
    reads++;
    return broken(route);
  });
  await page.goto(url);
  await expect(page.getByText('This conversation didn’t load')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Go home' })).toBeVisible();
  await expect(page.getByText(RAW)).toHaveCount(0);
  await page.waitForTimeout(2_000);
  expect(reads).toBeLessThan(12);
  await page.unroute('**/api/v1/workspace**');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByLabel(/^Message Researcher/)).toBeVisible({ timeout: 20_000 });
});

test('a settings page that does not load says so and fills itself in', async ({ page }) => {
  await page.route('**/api/v1/**', (route) =>
    /\/(workspace|events|state)/.test(route.request().url()) ? route.fallback() : broken(route),
  );
  await page.goto(`${BASE}/?settings=skills`);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Try again' }).first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(dialog.getByText(RAW)).toHaveCount(0);
  await page.unroute('**/api/v1/**');
  await expect(dialog.getByRole('button', { name: 'Try again' })).toHaveCount(0, {
    timeout: 30_000,
  });
});

test('past requests load in Logs, and a list that did not load fills itself in', async ({
  page,
  freshBot,
}) => {
  test.slow();
  const { bot } = await open(page, freshBot);
  await send(page, 'Save that as a skill');
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click({ timeout: 20_000 });
  await expect(page.getByText('Skill draft dismissed')).toBeVisible();
  await page.route('**/requests?**', broken);
  await page.goto(`${BASE}/logs?tab=requests&bot=${bot.id}`);
  await expect(page.getByText('Could not load past requests')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(RAW)).toHaveCount(0);
  await page.unroute('**/requests?**');
  await expect(page.getByRole('button', { name: /Weekly review.*Skill · Declined/ })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('Could not load past requests')).toHaveCount(0);
  await expect(page.getByText('Loading past requests…')).toHaveCount(0);
});
