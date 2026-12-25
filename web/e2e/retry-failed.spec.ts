import { expect, test, type MakeBot } from './fresh-bot';
import type { Page } from '@playwright/test';
import { RETRY_PORT } from '../playwright.config';
import { workspace } from './workspace';

const BASE = `http://127.0.0.1:${RETRY_PORT}`;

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
type Chat = { id: string; lastRunStatus?: string; retry?: unknown };
async function open(page: Page, freshBot: MakeBot) {
  const bot = await freshBot(BASE, {
    prefix: 'Researcher',
    model: { provider: 'openai', model: 'gpt-5.5' },
  });
  await page.goto(`${BASE}/b/${bot.id}/c/${bot.chatId}`);
  return { bot, chat: { id: bot.chatId } };
}
async function send(page: Page, text: string) {
  await page.getByLabel(/^Message Researcher/).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
async function runs(page: Page, chatId: string) {
  const state = await workspace<{ chats: Chat[] }>(page, `?chat=${chatId}`, BASE);
  return state.chats.find((c) => c.id === chatId)!;
}

test('out of credits: the reason is plain, the raw error is one click away, and another model answers', async ({
  page,
  freshBot,
}, info) => {
  const problems = watch(page);
  const { chat } = await open(page, freshBot);
  const message = `Plan my week around the school run ${info.project.name}`;
  await send(page, message);
  await expect(page.locator('#main').getByText('OpenAI credits ran out')).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText('Insufficient credits. Add more')).toHaveCount(0);
  await page.getByRole('button', { name: 'Details', exact: true }).click();
  await expect(page.getByText(/402 Insufficient credits/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set a backup model' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open OpenAI billing' })).toBeVisible();

  await expect(page.getByRole('status').filter({ hasText: 'Couldn’t finish' })).toBeVisible();
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeFocused();

  const trigger = page.getByRole('button', { name: /Try another model/ });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Run this reply on…')).toBeVisible();
  await expect(page.getByRole('option', { name: /GPT-6 Astra/ })).toBeVisible();
  await expect(page.getByRole('option', { name: /GPT-5\.5/ })).toHaveCount(0);
  await expect(page.getByText('Just this reply')).toBeVisible();
  await expect(page.getByRole('option', { name: /GPT-6 Astra/ })).toHaveAttribute(
    'data-highlighted',
  );
  await page.keyboard.press('Enter');
  await expect(page.getByText('I’ll take it from here', { exact: false }).last()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText(message, { exact: true })).toHaveCount(1);
  await expect(page.getByText('OpenAI credits ran out')).toHaveCount(1);
  await expect(
    page.getByRole('button', {
      name: 'An earlier try didn’t finish: OpenAI credits ran out',
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /— model for this chat$/ })).toHaveCount(0);
  expect((await runs(page, chat.id)).lastRunStatus).toBe('completed');
  expect(problems).toEqual([]);
});

test('a provider that stumbles mid-reply: the row says it is trying again, and once it answers nothing calls it a failure', async ({
  page,
  freshBot,
}, info) => {
  const problems = watch(page);
  const { chat } = await open(page, freshBot);
  await send(page, `Half done week ${info.project.name}`);
  const main = page.locator('#main');
  await expect(main.getByText(/Trying again…$/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('a schedule or reminder started it', { exact: false })).toHaveCount(
    0,
  );
  await expect(main.getByText('I’ll take it from here', { exact: false })).toBeVisible({
    timeout: 20_000,
  });
  await expect(main.getByText(/Trying again…$/)).toHaveCount(0);
  await expect(
    main.getByRole('button', {
      name: 'An earlier try didn’t finish: OpenAI isn’t answering right now',
      exact: true,
    }),
  ).toBeVisible();
  const { attention } = await workspace<{
    attention: { items: { chatId: string; kind: string }[] };
  }>(page, `?chat=${chat.id}`, BASE);
  expect(attention.items.filter((i) => i.chatId === chat.id && i.kind === 'failure')).toEqual([]);
  expect((await runs(page, chat.id)).lastRunStatus).toBe('completed');
  expect(problems).toEqual([]);
});
