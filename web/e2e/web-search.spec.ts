import { expect, test, type MakeBot } from './fresh-bot';
import type { Page } from '@playwright/test';
import { WEBSEARCH_PORT } from '../playwright.config';
import { nerdView } from './rung5-helpers';
import { z } from '../../contracts/schemas/schema';
import { writeFile } from 'node:fs/promises';

const BASE = `http://127.0.0.1:${WEBSEARCH_PORT}`;
const KEY = 'tvly-fixture-0123456789abcdef';
const BOT = 'PA';
const SearchProbe = z.object({
  searches: z.number().int().nonnegative(),
  runs: z.array(
    z.object({ id: z.string(), rootRunId: z.string(), requestId: z.string(), status: z.string() }),
  ),
  continuations: z.array(
    z.object({ referenceId: z.string(), rootRunId: z.string(), status: z.string() }),
  ),
});

function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (/Failed to load resource: the server responded with a status of 400/.test(message.text()))
      return;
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
async function openChat(page: Page, freshBot: MakeBot) {
  const bot = await freshBot(BASE, { prefix: BOT });
  await page.goto(`${BASE}/b/${bot.id}/c/${bot.chatId}`);
  await expect(page.getByLabel(`Message ${BOT}`)).toBeVisible();
  return bot;
}
async function say(page: Page, text: string) {
  const field = page.getByLabel(`Message ${BOT}`);
  await field.fill(text);
  await field.press('Enter');
}

test('no key: one request waits for a valid key, searches automatically on its original root and stays settled after reload', async ({
  page,
  freshBot,
}, info) => {
  const problems = watch(page);
  await nerdView(page, BASE, true);
  expect(
    (
      await page.request.post(`${BASE}/api/v1/web-search/key/remove`, {
        data: { provider: 'tavily' },
      })
    ).status(),
  ).toBe(200);
  const bot = await openChat(page, freshBot);
  let ownerMessages = 0;
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname === `/api/v1/chats/${bot.chatId}/messages`
    )
      ownerMessages++;
  });
  const probe = async () => {
    const response = await page.request.get(`${BASE}/__web-search?chat=${bot.chatId}`);
    expect(response.status()).toBe(200);
    return SearchProbe.parse(await response.json());
  };
  const before = await probe();

  await say(page, 'Search the web for search API prices');
  const card = page.getByRole('region', { name: 'Web search needs a provider' });
  await expect(card).toBeVisible();
  await page
    .getByRole('button', { name: /^Worked/ })
    .last()
    .click();
  await expect(
    page.getByText('Couldn’t search the web for “search API price per 1,000 queries”', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: 'Messages' })
      .getByText(/I can’t look this up until web search is set up/),
  ).toBeVisible();
  await expect
    .poll(async () => (await probe()).runs.map((run) => run.status))
    .toEqual(['completed']);
  const blocked = await probe();
  expect(blocked.searches).toBe(before.searches);
  expect(blocked.runs).toHaveLength(1);
  const root = blocked.runs[0]!.id;
  expect(blocked.runs[0]!.rootRunId).toBe(root);
  expect(blocked.continuations).toEqual([
    { referenceId: expect.any(String), rootRunId: root, status: 'pending' },
  ]);
  const link = card.getByRole('link', { name: /Open app\.tavily\.com/ });
  await expect(link).toHaveAttribute('href', 'https://app.tavily.com');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(card.getByText(/turn off “Allow use of query data”/)).toBeVisible();

  await card.getByRole('button', { name: 'Add key' }).click();
  await card.getByLabel('Tavily API key').fill('tvly-someone-elses-key');
  await card.getByRole('button', { name: 'Check and save' }).click();
  await expect(card.getByText(/didn’t accept that key/)).toBeVisible();
  expect(await probe()).toEqual(blocked);
  expect(ownerMessages).toBe(1);
  await card.getByLabel('Tavily API key').fill(KEY);
  await card.getByRole('button', { name: 'Check and save' }).click();
  await expect(
    page.getByText('Web search is set up. Botroom resumes this request if it is still eligible.'),
  ).toBeVisible();

  await expect(
    page.getByText('Searching the web for “search API price per 1,000 queries”', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /^Working · searched the web/ }).last(),
  ).toBeVisible();

  await expect(page.getByText('Tavily gives the most free searches.')).toBeVisible();
  const line = page
    .getByRole('button', { name: /^Worked.* · searched the web · 1 not run$/ })
    .last();
  await expect(line).toBeVisible();

  await expect(line).toHaveAttribute('aria-expanded', 'true');
  const list = page.getByRole('list', { name: 'Sources' }).last();
  const links = list.getByRole('link');
  await expect(links).toHaveCount(5);
  await expect(links.nth(0)).toContainText('API credits');
  await expect(list).toContainText('docs.tavily.com');
  await expect(links.nth(3)).toHaveAttribute('href', 'https://exa.ai/pricing');
  for (let i = 0; i < 5; i++)
    await expect(links.nth(i)).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(links.nth(2)).toContainText('Brave drops free Search API tier');

  await expect(page.getByText('5 results')).toBeVisible();
  await expect
    .poll(async () => (await probe()).runs.map((run) => run.status))
    .toEqual(['completed', 'completed']);
  const settled = await probe();
  expect(settled.searches).toBe(before.searches + 1);
  expect(settled.runs.map((run) => run.rootRunId)).toEqual([root, root]);
  expect(settled.runs[1]!.id).not.toBe(root);
  expect(settled.runs[1]!.requestId).toBe(
    `action-result-blocked-${blocked.continuations[0]!.referenceId}`,
  );
  expect(settled.continuations).toEqual([{ ...blocked.continuations[0], status: 'delivered' }]);
  await page.reload();
  await expect(page.getByText('Tavily gives the most free searches.')).toHaveCount(1);
  await page.waitForTimeout(750);
  const reloaded = await probe();
  const observationPath = info.outputPath('search-setup-observations.json');
  await writeFile(
    observationPath,
    JSON.stringify({ before, blocked, settled, reloaded, ownerMessages }, null, 2),
  );
  await info.attach('search-setup-observations', {
    path: observationPath,
    contentType: 'application/json',
  });
  expect(reloaded).toEqual(settled);
  expect(ownerMessages).toBe(1);

  await page.goto(`${page.url().split('?')[0]}?settings=web-search`);
  await expect(
    page.getByText(`Key ending ${KEY.slice(-4)}. Only your requests use it.`),
  ).toBeVisible();
  await expect(page.getByText('Spent on search')).toBeVisible();
  await nerdView(page, BASE, false);
  expect(problems).toEqual([]);
});
