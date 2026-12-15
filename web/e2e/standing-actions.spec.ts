import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fresh-bot';
import { STANDING_PORT } from '../playwright.config';

const BASE = `http://127.0.0.1:${STANDING_PORT}`;
const EVIDENCE = join(
  process.env.E2E_EVIDENCE ?? join(import.meta.dirname, '../../evidence'),
  'design-gate/standing-actions-20261125',
);
mkdirSync(EVIDENCE, { recursive: true });
const LOOKS = [
  { size: { width: 1440, height: 900 }, scheme: 'dark' },
  { size: { width: 390, height: 844 }, scheme: 'dark' },
] as const;

test('a watch carries a list it may do on its own, shown on the card, in Work and in the ledger', async ({
  page,
  freshBot,
}) => {
  test.setTimeout(90_000);
  await page
    .context()
    .route('https://connect.example.test/**', (route) =>
      route.fulfill({ body: 'Fixture sign-in' }),
    );
  await page.goto(`${BASE}/?settings=app-connections`);
  const google = page.getByRole('region', { name: 'Google', exact: true });
  const popup = page.waitForEvent('popup');
  await google.getByRole('button', { name: 'Connect Google', exact: true }).click();
  await (await popup).close();
  await google.getByRole('button', { name: 'I’ve signed in', exact: true }).click();
  await expect(google.getByRole('heading', { name: 'first@example.test' })).toBeVisible();

  const composer = page.getByRole('textbox', { name: /Message/ });
  for (const { size, scheme } of LOOKS) {
    const bot = await freshBot(BASE, { prefix: 'Standing' });
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(`${BASE}/b/${bot.id}/c/${bot.chatId}`);
    await composer.fill('Archive newsletters from my test inbox');
    await composer.press('Enter');
    const proposal = page.getByRole('article', { name: 'Start this mail watch?' });
    await expect(
      proposal.getByText(
        'It will also do these on its own: archive the mail, mark the mail read. Each is recorded and you can undo it. It will ask before anything else.',
      ),
    ).toBeVisible({ timeout: 20_000 });
    await proposal.scrollIntoViewIfNeeded();
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)));
    await page.screenshot({ path: join(EVIDENCE, `${size.width}-${scheme}-card.png`) });
    await proposal.getByRole('button', { name: 'Start watching' }).click();
    await page.goto(`${BASE}/b/${bot.id}/c/${bot.chatId}?panel=work`);
    await expect(
      page.getByText('Does on its own: archive the mail, mark the mail read'),
    ).toBeVisible();
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)));
    await page.screenshot({ path: join(EVIDENCE, `${size.width}-${scheme}-work-row.png`) });
    await page.getByRole('button', { name: 'Change', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: 'Archive the mail' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Mark the mail read' })).toBeChecked();
    await expect(
      page.getByRole('checkbox', { name: 'Put one of your labels on the mail' }),
    ).not.toBeChecked();
    await page.getByRole('checkbox', { name: 'Put one of your labels on the mail' }).check();
    await page.getByRole('checkbox', { name: 'Archive the mail' }).focus();
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)));
    await page.screenshot({ path: join(EVIDENCE, `${size.width}-${scheme}-work-editor.png`) });
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(
      page.getByText('Does on its own: archive the mail, mark the mail read'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);

    const hour = 3_600_000;
    let undone: number | null = null;
    await page.route('**/api/v1/trust', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.data.standing = [
        {
          id: 'standing-1',
          watchId: 'w1',
          botId: bot.id,
          tool: 'mail_archive',
          words: 'Archived “Your weekly digest” from news@example.test',
          undoable: true,
          undoneAt: undone,
          created: Date.now() - hour,
        },
        {
          id: 'standing-2',
          watchId: 'w1',
          botId: bot.id,
          tool: 'mail_mark_read',
          words: 'Marked “Receipt for order 4471” read',
          undoable: true,
          undoneAt: Date.now() - hour / 2,
          created: Date.now() - 2 * hour,
        },
      ];
      await route.fulfill({ response, json: body });
    });
    await page.route('**/api/v1/standing-actions/standing-1/undo', async (route) => {
      undone = Date.now();
      await route.fulfill({
        json: {
          data: {
            action: {
              id: 'standing-1',
              watchId: 'w1',
              botId: bot.id,
              tool: 'mail_archive',
              words: 'Archived',
              undoable: false,
              undoneAt: Date.now(),
              created: Date.now() - hour,
            },
          },
        },
      });
    });
    await page.goto(`${BASE}/?settings=safety`);
    const rows = page.locator('[data-audit-row="standing"]');
    await expect(rows).toContainText([
      'Archived “Your weekly digest” from news@example.test',
      'Marked “Receipt for order 4471” read',
    ]);
    await expect(rows.nth(1)).toContainText('Undone');
    await expect(rows.nth(1).getByRole('button', { name: 'Undo' })).toHaveCount(0);
    const row = rows.first();
    await expect(row).not.toContainText('Undone');
    await expect(row.getByRole('button', { name: 'Undo' })).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    await page.evaluate(() =>
      Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
          .map((a) => a.finished),
      ),
    );
    await page.screenshot({ path: join(EVIDENCE, `${size.width}-${scheme}-ledger.png`) });
    await row.getByRole('button', { name: 'Undo' }).click();
    await expect(row).toContainText('Undone');
    await expect(row.getByRole('button', { name: 'Undo' })).toHaveCount(0);
    expect(undone).not.toBeNull();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});
