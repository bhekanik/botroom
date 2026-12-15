import { expect, test, type MakeBot } from './fresh-bot';
import type { Page } from '@playwright/test';
import { VAULT_CONTROL_PORT, VAULT_PORT } from '../playwright.config';

const BASE = `http://127.0.0.1:${VAULT_PORT}`;
const VALUE = 'Tr0ub4dor&3-fixture-value';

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

async function openChat(page: Page, freshBot: MakeBot, prefix: string) {
  expect(
    (await page.request.post(`http://127.0.0.1:${VAULT_CONTROL_PORT}/vault/seed`)).status(),
  ).toBe(204);
  const bot = await freshBot(BASE, { prefix });
  await page.goto(`${BASE}/b/${bot.id}/c/${bot.chatId}`);
  await expect(page.getByLabel(`Message ${prefix}`)).toBeVisible();
  return { bot };
}
async function say(page: Page, botName: string, text: string) {
  const field = page.getByLabel(`Message ${botName}`);
  await field.fill(text);
  await field.press('Enter');
}
function leakWatch(page: Page, needle: string) {
  const leaks: string[] = [];
  page.on('response', async (response) => {
    if (!response.url().startsWith(BASE + '/api/')) return;
    try {
      if ((await response.text()).includes(needle))
        leaks.push(`${response.request().method()} ${response.url()}`);
    } catch {}
  });
  return leaks;
}

test('a bot asks for a credential: the card takes it once, then shows "Saved to your vault"', async ({
  page,
  freshBot,
}) => {
  const problems = watch(page);
  const leaks = leakWatch(page, VALUE);
  const { bot: pa } = await openChat(page, freshBot, 'PA');
  await say(page, 'PA', 'Need mail credentials please');
  const card = page.getByRole('article', { name: 'Gmail app password' });
  await expect(card).toBeVisible();
  await expect(card).toContainText(`${pa.name} needs a credential`);
  await expect(card).toContainText(
    `Only ${pa.name} can use it, for imap.gmail.com and mxr on your computer, and never sees it.`,
  );
  await expect(card).toContainText('never sees it');
  const field = card.getByLabel('Gmail app password');
  await expect(field).toHaveAttribute('type', 'password');
  await expect(field).toHaveAttribute('autocomplete', 'current-password');
  await expect(field).toHaveAttribute('name', 'password');
  await expect(field).toBeFocused();
  await expect(page.locator('#work-status [role="status"]')).toHaveText(
    /Waiting for your credential/,
  );

  await card.getByRole('button', { name: 'Save to vault' }).click();
  await expect(card.getByText('Enter gmail app password.')).toBeVisible();
  await field.fill(VALUE);
  await card.getByRole('button', { name: 'Save to vault' }).click();
  const record = page.locator('[id^="credential-"]').filter({ hasText: 'Saved to your vault' });
  await expect(record).toContainText('Gmail app password');
  await expect(record.getByRole('button', { name: 'Manage' })).toBeVisible();
  await expect(page.getByText(VALUE)).toHaveCount(0);
  expect(
    await page
      .locator('input')
      .evaluateAll((inputs) => inputs.map((i) => (i as HTMLInputElement).value)),
  ).not.toContain(VALUE);
  await expect(
    page
      .getByRole('region', { name: 'Messages' })
      .getByText(/I will use \{\{secret:gmail_app_password\}\}/),
  ).toBeVisible();

  await record.getByRole('button', { name: 'Manage' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog.getByRole('group', { name: 'Gmail app password' })).toBeVisible();
  expect(leaks).toEqual([]);
  expect(problems).toEqual([]);
});
