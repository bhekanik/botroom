import { expect, test, type Page } from '@playwright/test';
import { ABOUTYOU_PORT } from '../playwright.config';
import { workspace } from './workspace';

const BASE = `http://127.0.0.1:${ABOUTYOU_PORT}`;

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
async function as(page: Page, who: 'owner' | 'naledi') {
  await page.context().clearCookies();
  if (who === 'naledi')
    await page.context().addCookies([{ name: 'fixture-account', value: 'naledi', url: BASE }]);
}
type State = { bots: { id: string; name: string }[] };
type Entry = { id: string; text: string; revision: number };
const post = (page: Page, path: string, body: unknown) =>
  page.request.post(`${BASE}${path}`, { data: body, headers: { origin: BASE } });
const botNamed = async (page: Page, name: string) =>
  (await workspace<State>(page, '', BASE)).bots.find((b) => b.name === name)!;
async function newChat(page: Page, botName: string) {
  const bot = await botNamed(page, botName);
  const chat = {
    id: (
      (await (await post(page, '/api/v1/desks', { botId: bot.id })).json()).data as {
        chatId: string;
      }
    ).chatId,
  };
  return { bot, chat };
}
async function clear(page: Page) {
  const { entries } = (
    (await (await page.request.get(`${BASE}/api/v1/about-you`)).json()) as {
      data: { entries: Entry[] };
    }
  ).data;
  for (const entry of entries)
    await post(page, `/api/v1/about-you/entries/${entry.id}/remove`, {
      expectedRevision: entry.revision,
    });
  await post(page, '/api/v1/about-you/setting', { enabled: true });
}
async function send(page: Page, botName: string, text: string) {
  const field = page.getByLabel(`Message ${botName}`);
  await field.fill(text);
  await field.press('Enter');
}

test('“I’m vegetarian” is remembered with Undo, another bot knows it in a new chat, and Forget removes it so it does not come back', async ({
  page,
}) => {
  test.setTimeout(40_000);
  const problems = watch(page);
  await as(page, 'owner');
  await clear(page);
  const first = await newChat(page, 'ButlerBot');
  await page.goto(`${BASE}/b/${first.bot.id}/c/${first.chat.id}`);
  await send(page, 'ButlerBot', "By the way, I'm vegetarian.");
  const line = page.locator('[id^="about-you-"]').filter({ hasText: 'Remembered about you' });
  await expect(line).toContainText('Remembered about you: Vegetarian');
  await expect(line.getByRole('button', { name: 'Undo' })).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Messages' }).getByText('Noted. I’ll keep meals meat-free.'),
  ).toBeVisible();

  const second = await newChat(page, 'PA');
  await page.goto(`${BASE}/b/${second.bot.id}/c/${second.chat.id}`);
  await send(page, 'PA', 'What should I cook tonight?');
  await expect(
    page
      .getByRole('region', { name: 'Messages' })
      .getByText('As you’re vegetarian: a mushroom and spinach risotto, about 35 minutes.'),
  ).toBeVisible();

  await page.goto(`${BASE}/b/${first.bot.id}/c/${first.chat.id}`);
  await line.getByRole('button', { name: 'About you' }).click();
  await expect(page).toHaveURL(/settings=about/);
  const settings = page.getByRole('dialog');
  await expect(settings.getByRole('switch', { name: 'Use About you in my chats' })).toBeChecked();
  const entry = settings.getByRole('group', { name: 'Vegetarian' });
  await expect(entry).toContainText('From ButlerBot');
  await expect(entry).toContainText('Seen by all your bots');
  await entry.getByRole('button', { name: 'Why does it think that?' }).click();
  await expect(entry).toContainText("You said: “I'm vegetarian”");
  await entry.getByRole('button', { name: 'Forget' }).click();
  const confirm = entry.getByRole('group', { name: 'Forget Vegetarian?' });
  await expect(confirm).toContainText('Forget removes the line “Vegetarian”');
  await confirm.getByRole('button', { name: 'Keep it' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(entry).toBeVisible();
  await entry.getByRole('button', { name: 'Forget' }).click();
  await confirm.getByRole('button', { name: 'Forget', exact: true }).click();
  await expect(settings.getByText('Nothing yet')).toBeVisible();

  await page.goto(`${BASE}/b/${first.bot.id}/c/${first.chat.id}`);
  const forgotten = page
    .locator('[id^="about-you-"]')
    .filter({ hasText: 'Forgotten from About you' })
    .last();
  await expect(forgotten).toBeVisible();
  await expect(forgotten).not.toContainText('Vegetarian');

  const again = await newChat(page, 'PA');
  await page.goto(`${BASE}/b/${again.bot.id}/c/${again.chat.id}`);
  await send(page, 'PA', "By the way, I'm vegetarian.");
  await expect(
    page.getByRole('region', { name: 'Messages' }).getByText('Noted. I’ll keep meals meat-free.'),
  ).toBeVisible();
  const stored = (
    (await (await page.request.get(`${BASE}/api/v1/about-you`)).json()) as {
      data: { entries: Entry[] };
    }
  ).data.entries;
  expect(stored).toEqual([]);
  expect(problems).toEqual([]);
});
