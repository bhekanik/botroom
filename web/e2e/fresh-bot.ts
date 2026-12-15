import { test as base } from '@playwright/test';

export interface FreshBot {
  id: string;
  name: string;
  chatId: string;
}
export type MakeBot = (
  origin: string,
  options?: { prefix?: string; model?: { provider: string; model: string } },
) => Promise<FreshBot>;

export const test = base.extend<{ freshBot: MakeBot }>({
  freshBot: async ({ page }, use, info) => {
    const made: { id: string; name: string; origin: string }[] = [];
    await use(async (origin, options = {}) => {
      const name = `${options.prefix ?? 'Fresh'} ${info.project.name} ${Math.random().toString(36).slice(2, 7)}`;
      const created = await page.request.post(`${origin}/api/v1/bots`, {
        data: { name, instructions: 'A bot made for one journey.', ...options.model },
        headers: { origin },
      });
      if (created.status() !== 201)
        throw new Error(`Could not make a bot: ${created.status()} ${await created.text()}`);
      const bot = ((await created.json()) as { data: { id: string } }).data;
      made.push({ id: bot.id, name, origin });
      const desk = await page.request.post(`${origin}/api/v1/desks`, {
        data: { botId: bot.id },
        headers: { origin },
      });
      return {
        id: bot.id,
        name,
        chatId: ((await desk.json()) as { data: { chatId: string } }).data.chatId,
      };
    });
    for (const bot of made) {
      for (let attempt = 0; attempt < 40; attempt++) {
        const response = await page.request
          .post(`${bot.origin}/api/v1/bots/${bot.id}/delete`, {
            data: { confirmName: bot.name },
            headers: { origin: bot.origin },
          })
          .catch(() => null);
        if (!response || response.status() < 409) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
  },
});

export { expect } from '@playwright/test';
