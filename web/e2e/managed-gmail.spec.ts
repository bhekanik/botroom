import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseManagedConnections } from '../../contracts/schemas/managed-connectors';
import { expect, test } from './fresh-bot';
import { MANAGEDGMAIL_PORT } from '../playwright.config';

const BASE = `http://127.0.0.1:${MANAGEDGMAIL_PORT}`;
const REPLY_WAIT = { timeout: 20_000 };
const EVIDENCE = join(
  process.env.E2E_EVIDENCE ?? join(import.meta.dirname, '../../evidence'),
  'design-gate/arrivals-20261125',
);
mkdirSync(EVIDENCE, { recursive: true });
const LOOKS = [
  { size: { width: 1440, height: 900 }, scheme: 'dark' },
  { size: { width: 390, height: 844 }, scheme: 'dark' },
] as const;

test.describe.configure({ timeout: 120_000 });

test.beforeEach(async ({ page }) => {
  const endpoint = `${BASE}/api/v1/managed-connections`;
  const response = await page.request.get(endpoint);
  await expect(response).toBeOK();
  const { data } = await response.json();
  const google = parseManagedConnections(data).apps.find((app) => app.id === 'googlesuper');
  for (const { id } of google?.connections ?? []) {
    const removed = await page.request.post(endpoint, {
      data: { action: 'remove', connectionId: id },
      headers: { origin: BASE },
    });
    await expect(removed).toBeOK();
  }
});

test('choosing Calendar before sign-in grants access to Calendar alone', async ({ page }) => {
  await page
    .context()
    .route('https://connect.example.test/**', (route) =>
      route.fulfill({ body: 'Fixture sign-in' }),
    );
  await page.goto(`${BASE}/?settings=app-connections`);
  const google = page.getByRole('region', { name: 'Google', exact: true });
  await expect(google.getByText('Not connected')).toBeVisible();
  await google.getByRole('button', { name: 'Choose services', exact: true }).click();
  const picker = google.getByRole('group', { name: 'Choose Google services' });
  await picker.getByRole('button', { name: 'Clear all', exact: true }).click();
  await picker.getByRole('checkbox', { name: /Calendar/ }).check();
  const popup = page.waitForEvent('popup');
  await google.getByRole('button', { name: /^Continue to Google/ }).click();
  const signIn = await popup;
  await expect(signIn).toHaveURL(/^https:\/\/connect\.example\.test\//);
  expect(await signIn.evaluate(() => window.opener === null)).toBe(true);
  const calendar = google
    .getByRole('heading', { name: 'Google sign-in pending' })
    .locator('../..')
    .filter({ hasText: 'Calendar · Started' });
  await expect(
    calendar.getByText(
      'Your email address will appear here after you finish signing in with Google.',
    ),
  ).toBeVisible();
  await google.getByRole('button', { name: 'I’ve signed in', exact: true }).click();
  await expect(google.getByText('Access: Read Calendar, Create Calendar events')).toBeVisible();
  await expect(
    google.getByRole('heading', { name: 'first@example.test', exact: true }),
  ).toBeVisible();
  await expect(google.getByText(/Read Gmail/)).toHaveCount(0);
  await signIn.close();
  await google.getByRole('button', { name: /^Manage access/ }).click();
  await expect(google.getByRole('checkbox', { name: /Calendar/ })).toBeChecked();
  await expect(google.getByRole('checkbox', { name: /Gmail/ })).not.toBeChecked();
  await google.getByRole('button', { name: 'Cancel', exact: true }).click();
  await google.getByRole('button', { name: /^Remove first@example.test/ }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Remove account', exact: true })
    .click();
  await expect(google.getByText('Not connected')).toBeVisible();
});

test('two Google accounts grant Gmail access, a bot searches both and sends from one after approval, and one is removed', async ({
  page,
  freshBot,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page
    .context()
    .route('https://connect.example.test/**', (route) =>
      route.fulfill({ body: 'Fixture sign-in' }),
    );
  await page.goto(`${BASE}/?settings=tools`);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^App connections/ }).click();
  await expect(dialog.getByRole('heading', { name: 'App connections', exact: true })).toBeVisible();
  const google = dialog.getByRole('region', { name: 'Google', exact: true });
  await expect(google.getByText('Not connected')).toBeVisible();
  for (const [, email] of [
    ['Connect Google', 'first@example.test'],
    ['Connect another Google', 'second@example.test'],
  ]) {
    await google.getByRole('button', { name: 'Choose services', exact: true }).click();
    const picker = google.getByRole('group', { name: 'Choose Google services' });
    await expect(picker.getByRole('checkbox', { name: /Calendar/ })).toBeChecked();
    await expect(google.getByRole('button', { name: /^Continue to Google/ })).toBeEnabled();
    await picker.getByRole('button', { name: 'Clear all', exact: true }).click();
    await expect(google.getByRole('button', { name: /^Continue to Google/ })).toBeDisabled();
    await picker.getByRole('checkbox', { name: /Gmail/ }).check();
    const popup = page.waitForEvent('popup');
    await google.getByRole('button', { name: /^Continue to Google/ }).click();
    const signIn = await popup;
    await expect(signIn).toHaveURL(/^https:\/\/connect\.example\.test\//);
    await expect(google.getByRole('link', { name: /Continue to sign-in/ })).toHaveAttribute(
      'href',
      /^https:\/\/connect\.example\.test\//,
    );
    await expect(
      google.getByText(
        'Your email address will appear here after you finish signing in with Google.',
      ),
    ).toBeVisible();
    await google.getByRole('button', { name: 'I’ve signed in', exact: true }).click();
    await expect(google.getByRole('heading', { name: email, exact: true })).toBeVisible();
    await signIn.close();
  }
  await expect(google.getByText('Connected')).toHaveCount(2);
  await expect(google.getByText('Access: Read Gmail, Send Gmail')).toHaveCount(2);
  const bot = await freshBot(BASE, { prefix: 'ButlerBot' });
  await page.goto(`${BASE}/b/${bot.id}/c/${bot.chatId}`);
  const composer = page.getByRole('textbox', { name: /Message/ });
  await composer.fill('Search my Gmail accounts');
  await composer.press('Enter');
  const messages = page.getByRole('region', { name: 'Messages' });
  await expect(messages.getByText(/first@example.test: Artificial appointment/)).toBeVisible(
    REPLY_WAIT,
  );
  await expect(messages.getByText(/second@example.test: Artificial appointment/)).toBeVisible(
    REPLY_WAIT,
  );
  const watcher = await freshBot(BASE, { prefix: 'Watch' });
  await page.goto(`${BASE}/b/${watcher.id}`);
  await composer.fill('Watch my test inbox');
  await composer.press('Enter');
  const watch = page.getByRole('article', { name: 'Start this mail watch?' });
  await expect(
    watch.getByText('Watch: new mail in first@example.test, every 5 minutes.'),
  ).toBeVisible(REPLY_WAIT);
  await expect(
    watch.getByText(
      'It opens no new permissions and will ask before sending or changing anything outside.',
    ),
  ).toBeVisible();
  await watch.getByRole('button', { name: 'Start watching' }).click();
  await expect(
    messages.getByText('I’ll watch for it. You can pause or remove it in Work.'),
  ).toBeVisible(REPLY_WAIT);
  const original = page.viewportSize()!;
  for (const { size, scheme } of LOOKS) {
    const looked = await freshBot(BASE, { prefix: 'Watch' });
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(`${BASE}/b/${looked.id}/c/${looked.chatId}`);
    await composer.fill('Watch my test inbox');
    await composer.press('Enter');
    const proposal = page.getByRole('article', { name: 'Start this mail watch?' });
    await expect(proposal).toBeVisible(REPLY_WAIT);
    await proposal.scrollIntoViewIfNeeded();
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)));
    await page.screenshot({ path: join(EVIDENCE, `${size.width}-${scheme}-proposal-card.png`) });
    await proposal.getByRole('button', { name: 'Start watching' }).click();
    await expect(
      page.getByText('I’ll watch for it. You can pause or remove it in Work.'),
    ).toBeVisible(REPLY_WAIT);
    await page.goto(`${BASE}/b/${looked.id}/c/${looked.chatId}?panel=work`);
    const row = page.getByText('new mail in first@example.test').first();
    await expect(row).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove', exact: true })).toBeVisible();
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)));
    await page.screenshot({ path: join(EVIDENCE, `${size.width}-${scheme}-work-row.png`) });
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(page.getByText('Paused', { exact: false }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  }
  await page.setViewportSize(original);
  await page.emulateMedia({ colorScheme: 'dark' });
  const sender = await freshBot(BASE, { prefix: 'Mail' });
  await page.goto(`${BASE}/b/${sender.id}`);
  await composer.fill('Email Jo from my second account');
  await composer.press('Enter');
  const card = page.getByRole('article', { name: 'Send 1 email' });
  await expect(card).toBeVisible(REPLY_WAIT);
  await expect(card.locator('[data-eyebrow]')).toHaveText(`${sender.name} wants to send`);
  await expect(card.locator('[data-message-field="from"]')).toContainText('second@example.test');
  await expect(card.locator('[data-message-field="to"]')).toContainText('jo@example.test');
  await expect(card.getByRole('region', { name: 'Message text' })).toContainText(
    'Fictional body for the fixture.',
  );
  await expect(card.getByRole('button', { name: 'Don’t send', exact: true })).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await card.getByRole('button', { name: 'Edit', exact: true }).click();
  const editor = page.getByRole('article', { name: 'Edit the email' });
  await editor.getByRole('textbox', { name: 'Subject' }).fill('Edited in the card');
  await editor.getByRole('textbox', { name: 'Plain text' }).fill('Edited  text.\nSecond line.');
  await editor.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    messages.getByText('Send “Edited in the card”. Sent from second@example.test.'),
  ).toBeVisible(REPLY_WAIT);
  await page.goto(`${BASE}/?settings=app-connections`);
  const first = google
    .getByRole('heading', { name: 'first@example.test', exact: true })
    .locator('..')
    .locator('..');
  await first.getByRole('button', { name: 'Remove first@example.test', exact: true }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm.getByRole('button', { name: 'Keep connected' })).toBeFocused();
  await confirm.getByRole('button', { name: 'Keep connected' }).click();
  await expect(
    google.getByRole('heading', { name: 'first@example.test', exact: true }),
  ).toBeVisible();
  await first.getByRole('button', { name: 'Remove first@example.test', exact: true }).click();
  await confirm.getByRole('button', { name: 'Remove account', exact: true }).click();
  await expect(
    google.getByRole('heading', { name: 'first@example.test', exact: true }),
  ).toHaveCount(0);
  await expect(google.getByRole('heading', { name: 'second@example.test' })).toBeVisible();
  await expect(dialog.getByRole('status').filter({ hasText: 'Removed.' })).toBeVisible();
  expect(errors).toEqual([]);
});
