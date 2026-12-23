import { expect, test, type Page } from '@playwright/test';
import { DELETEBOT_PORT } from '../playwright.config';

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

type Api = { post: (path: string, data: unknown) => Promise<{ status: number; data: any }> };
const api = (page: Page): Api => ({
  post: async (path, data) => {
    const response = await page.request.post(path, {
      data,
      headers: { origin: new URL(page.url()).origin },
    });
    return {
      status: response.status(),
      data: ((await response.json()) as { data?: unknown }).data,
    };
  },
});

async function botWithConversation(page: Page, name: string) {
  await page.goto('/');
  const made = await api(page).post('/api/v1/bots', {
    name,
    instructions: 'Throwaway for the clear-conversation journey.',
  });
  expect(made.status).toBe(201);
  const botId = made.data.id as string;
  const desk = await api(page).post('/api/v1/desks', { botId });
  const chatId = desk.data.chatId as string;
  const sent = await api(page).post(`/api/v1/chats/${chatId}/messages`, {
    operationId: crypto.randomUUID(),
    text: 'The levy receipt is due on Friday',
  });
  expect(sent.status).toBe(202);
  return { botId, chatId };
}

async function openClear(page: Page, name: string) {
  await page.getByRole('button', { name: `More for ${name}` }).click();
  await page.getByRole('menuitem', { name: /Clear conversation/ }).click();
  const dialog = page.getByRole('alertdialog', { name: `Clear the conversation with “${name}”?` });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('the owner clears a conversation from the bot’s menu: a copy first, an empty conversation without a reload, a second tab follows, and the bot answers again', async ({
  page,
  context,
}, info) => {
  test.setTimeout(60_000);
  const problems = watch(page);
  const name = `Clearable ${info.project.name} ${info.repeatEachIndex}-${info.retry}`;
  const { botId, chatId } = await botWithConversation(page, name);
  await page.goto(`/b/${botId}`);
  const said = page.getByText('The levy receipt is due on Friday');
  await expect(said).toBeVisible({ timeout: 20_000 });
  const second = await context.newPage();
  watch(second);
  await second.goto(`/b/${botId}`);
  await expect(second.getByText('The levy receipt is due on Friday')).toBeVisible({
    timeout: 20_000,
  });
  let navigations = 0;
  page.on('framenavigated', () => {
    navigations += 1;
  });

  const dialog = await openClear(page, name);
  await expect(dialog).toContainText('Every message and reply in the conversation');
  await expect(dialog).toContainText(
    'The bot, what it remembers and knows, its schedules, its work and its computer',
  );
  await expect(dialog.getByRole('button', { name: 'Download a copy first' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  const before = await page.request.get(`/api/v1/chats/${chatId}/transcript`);
  expect(JSON.stringify(await before.json())).toContain('The levy receipt is due on Friday');

  const again = await openClear(page, name);
  const download = page.waitForEvent('download');
  await again.getByRole('button', { name: 'Download a copy first' }).click();
  expect((await download).suggestedFilename()).toBe(`${name.replace(/ /g, '-')}.md`);
  await expect(again.getByText(`Copy saved as ${name.replace(/ /g, '-')}.md.`)).toBeVisible();
  const request = page.waitForRequest(
    (sent) =>
      new URL(sent.url()).pathname === `/api/v1/bots/${botId}/conversation/clear` &&
      sent.method() === 'POST',
  );
  await again.getByRole('button', { name: 'Clear conversation' }).click();
  expect((await request).postDataJSON()).toEqual({
    operationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
  });
  await expect(again).toBeHidden();

  const after = (await (await page.request.get(`/api/v1/chats/${chatId}/transcript`)).json()) as {
    data: { entries: unknown[] };
  };
  expect(after.data.entries).toEqual([]);
  await expect(page.locator('[data-bot-row]', { hasText: name })).toHaveCount(1);
  expect(navigations, 'the page was not reloaded').toBe(0);
  await expect(second.getByText('The levy receipt is due on Friday')).toBeHidden();

  const sent = await api(page).post(`/api/v1/chats/${chatId}/messages`, {
    operationId: crypto.randomUUID(),
    text: 'A fresh start',
  });
  expect(sent.status).toBe(202);
  await expect(page.getByText('A fresh start')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('The levy receipt is due on Friday')).toBeHidden();

  await expect(page.locator('[role="alert"]:not([data-ui-sdk-announcer])')).toHaveCount(0);
  expect(
    problems.filter((problem) => !/status of (404|409)/.test(problem)),
    'no console error, page error or CSP violation but those two',
  ).toEqual([]);
  expect((await api(page).post(`/api/v1/bots/${botId}/delete`, { confirmName: name })).status).toBe(
    200,
  );
});
