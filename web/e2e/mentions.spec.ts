import { expect, test } from './fresh-bot';

test('typing @ lists the other bots above the caret, and choosing one puts its name in the message @phone', async ({
  page,
  freshBot,
}) => {
  const origin = new URL((await page.goto('/'))!.url()).origin;
  const bot = await freshBot(origin, { prefix: 'Mention' });
  await page.goto(`/b/${bot.id}`);
  const field = page.getByLabel(`Message ${bot.name}`, { exact: true });
  await field.click();
  await page.keyboard.type('ask @');
  const list = page.getByRole('listbox', { name: 'Bots to ask' });
  await expect(list).toBeVisible();
  await expect(list.getByRole('option', { name: bot.name })).toHaveCount(0);
  const popup = page.locator('[data-slot="trigger-menu-content"]').filter({ has: list });
  const [popupBox, fieldBox] = [(await popup.boundingBox())!, (await field.boundingBox())!];
  expect(popupBox.y + popupBox.height).toBeLessThanOrEqual(fieldBox.y + fieldBox.height);
  expect(popupBox.x + popupBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);

  await page.keyboard.type('find');
  await expect(list.getByRole('option')).toHaveText(['Job Finder']);
  await page.keyboard.press('Enter');
  await expect(field).toHaveValue('ask @Job Finder ');
  await expect(list).toBeHidden();
  await expect(field).toBeFocused();

  await page.keyboard.type('and @inv');
  await list.getByRole('option', { name: 'InvestBot' }).click();
  await expect(field).toHaveValue('ask @Job Finder and @InvestBot ');

  await page.keyboard.type('@job');
  await expect(list).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(field).toHaveValue('ask @Job Finder and @InvestBot @job');

  await page.keyboard.press('Enter');
  await expect(field).toHaveValue('');
});
