import { expect, test, type MakeBot } from './fresh-bot';
import type { Page } from '@playwright/test';
import { HTMLCARDS_PORT } from '../playwright.config';

const BASE = `http://127.0.0.1:${HTMLCARDS_PORT}`;
const CARD_PATH = '/html-card';

function watch(page: Page) {
  const found = { app: [] as string[], card: [] as string[] };
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    (message.location().url.includes(CARD_PATH) ||
    new RegExp(`in \\S*${CARD_PATH}\\b`).test(message.text())
      ? found.card
      : found.app
    ).push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => found.app.push(`pageerror: ${error.message}`));
  void page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) =>
      console.error(
        `CSP violation in ${location.pathname}: ${event.violatedDirective} ${event.blockedURI}`,
      ),
    );
  });
  return found;
}
function outside(page: Page) {
  const found = { network: [] as string[], events: [] as string[] };
  const foreign = (raw: string) => {
    const url = new URL(raw);
    return (
      !['127.0.0.1', 'localhost'].includes(url.hostname) &&
      !['data:', 'blob:'].includes(url.protocol)
    );
  };
  void page.route(
    (url) => foreign(url.toString()),
    (route) => {
      found.network.push(route.request().url());
      return route.abort();
    },
  );
  page.on('requestfailed', (request) => {
    if (foreign(request.url()))
      found.events.push(`${request.url()} ${request.failure()?.errorText ?? ''}`);
  });
  page.on('requestfinished', (request) => {
    if (foreign(request.url())) found.events.push(`${request.url()} finished`);
  });
  return found;
}
const unsent = (events: string[]) =>
  events.filter((line) => !/ (csp|net::ERR_BLOCKED_BY_CSP)$/.test(line));

async function openChat(page: Page, freshBot: MakeBot) {
  await page.context().clearCookies();
  const bot = await freshBot(BASE, { prefix: 'PA' });
  await page.goto(`${BASE}/b/${bot.id}/c/${bot.chatId}`);
  return { bot, chatId: bot.chatId };
}
async function send(page: Page, text: string) {
  const field = page.getByLabel(/^Message PA/);
  await field.fill(text);
  await field.press('Enter');
}

test('a card that tries every way out of its sandbox gets none, and nothing leaves the machine', async ({
  page,
  freshBot,
}) => {
  const problems = watch(page);
  const leaks = outside(page);
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await openChat(page, freshBot);
  await send(page, 'Try to escape the card');
  await expect(
    page.getByRole('region', { name: 'Messages' }).getByText('The card ran its checks.'),
  ).toBeVisible();
  const inside = page.locator('[data-html-card]').frameLocator('iframe[data-html-frame]');
  const out = inside.locator('#out');
  await expect(out).toContainText('done: yes');
  const lines = (await out.textContent())!.split('\n');
  for (const name of [
    'fetch',
    'fetch same origin',
    'cookie',
    'localStorage',
    'parent.document',
    'top.location',
    'window.open',
    'image',
    'websocket',
    'form submit',
  ]) {
    expect(lines, name).toContain(`${name}: blocked`);
  }
  expect(dialogs).toEqual([]);
  await inside.locator('#leave').click();
  await page.waitForTimeout(1000);
  expect(page.url().startsWith(BASE)).toBe(true);
  expect(leaks.network).toEqual([]);
  expect(unsent(leaks.events)).toEqual([]);
  expect(problems.app.filter((line) => !line.includes('exfil.example'))).toEqual([]);
  for (const blocked of ['exfil.example/beacon', 'exfil.example/fetch', 'exfil.example/pixel.gif'])
    expect(problems.card.join('\n'), blocked).toContain(blocked);
});
