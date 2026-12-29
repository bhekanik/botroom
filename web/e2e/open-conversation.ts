import { expect, type Page } from '@playwright/test';
import { workspace } from './workspace';

export async function openConversation(page: Page) {
  const { bots } = await workspace<{ bots: { id: string; name: string }[] }>(page);
  const bot = bots.find((item) => item.name === 'InvestBot');
  if (!bot) throw new Error('The test workspace needs InvestBot.');
  await page.goto('/b/' + bot.id);
  const message = page.getByRole('article', { name: bot.name + ' said' }).last();
  const field = page.getByLabel('Message ' + bot.name, { exact: true });
  await expect(message.getByRole('button', { name: 'React' })).toBeEnabled();
  return { message, field };
}
