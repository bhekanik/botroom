import { expect, test, type Locator } from '@playwright/test';
import { workspace } from './workspace';

async function bounds(item: Locator) {
  return item.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect);
}

test(
  'a short phone keeps the schedule and its actions in reach',
  { tag: '@phone' },
  async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const { bots } = await workspace<{ bots: { id: string; name: string }[] }>(page);
    const pa = bots.find((bot) => bot.name === 'PA')!;
    await page.goto('/b/' + pa.id);
    const field = page.getByLabel('Message PA', { exact: true });
    await expect(field).toBeVisible();
    const card = page.getByRole('article', { name: 'Add this schedule?' });
    const change = card.getByRole('button', { name: 'Change it', exact: true });
    const decline = card.getByRole('button', { name: 'Don’t change' });
    const add = page.getByRole('button', { name: 'Add', exact: true });

    await expect(async () => {
      const yes = await bounds(change);
      const no = await bounds(decline);
      const input = await bounds(field);
      const plus = await bounds(add);
      expect((await bounds(card.getByRole('heading'))).top).toBeGreaterThanOrEqual(
        (await bounds(page.getByRole('button', { name: 'PA details' }))).bottom,
      );
      expect(yes.top).toBe(no.top);
      expect(yes.left).toBeGreaterThan(no.right);
      expect(yes.y + yes.height / 2).toBeGreaterThan((568 * 2) / 3);
      expect(input.right).toBeLessThanOrEqual(plus.left);
      for (const box of [yes, no, plus]) {
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
    }).toPass({ timeout: 10000 });

    await field.fill('Can you also check whether collection changes over the holidays?');
    expect((await bounds(field)).bottom).toBeLessThanOrEqual((await bounds(add)).top);
    await field.clear();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(async () => (await bounds(change)).bottom < (await bounds(decline)).top)
      .toBe(true);
  },
);

for (const name of ['InvestBot', 'Household Calendar and School Reminders']) {
  test(`a short phone keeps ${name} clear of Call`, { tag: '@phone' }, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const { bots } = await workspace<{ bots: { id: string; name: string }[] }>(page);
    const bot = bots.find((item) => item.name === 'InvestBot')!;
    if (name !== bot.name) {
      await page.route('**/api/v1/workspace*', async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        const response = await route.fetch();
        if (response.status() === 204) return route.fulfill({ response });
        const body = await response.json();
        const target = body.data?.bots?.find((item: { id: string }) => item.id === bot.id);
        if (target) target.name = name;
        await route.fulfill({ response, json: body });
      });
    }
    try {
      await page.goto('/b/' + bot.id);
      const field = page.getByLabel(`Message ${name}`, { exact: true });
      await expect(field).toHaveAttribute('placeholder', 'Message');
      await page.evaluate(() => document.fonts.ready);
      const details = page.getByRole('button', { name: `${name} details`, exact: true });
      const title = details.getByText(name, { exact: true });
      const targets = [
        page.getByRole('link', { name: 'Back to bots' }),
        details,
        page.getByRole('button', { name: `Call ${name}`, exact: true }),
        page.getByRole('button', { name: 'Show bot panel' }),
      ];
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 568 });
        const boxes = await Promise.all(targets.map(bounds));
        let right = 0;
        for (const box of boxes) {
          expect(box.left).toBeGreaterThan(right);
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.height).toBeGreaterThanOrEqual(44);
          right = box.right;
        }
        expect(right).toBeLessThanOrEqual(width);
        expect((await bounds(title)).right).toBeLessThanOrEqual((await bounds(details)).right);
        expect(await title.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(
          name !== bot.name,
        );
        expect((await bounds(field)).height).toBe(52);
        const voice = page.getByRole('button', { name: 'Start voice mode' });
        const send = page.getByRole('button', { name: 'Send', exact: true });
        const position = await voice.boundingBox();
        const empty = await field.boundingBox();
        await field.fill('Yes');
        await expect(send).toBeEnabled();
        expect(await send.boundingBox()).toEqual(position);
        expect(await field.boundingBox()).toEqual(empty);
        await field.fill('What is happening this weekend? Please include the times.');
        expect(await send.boundingBox()).toEqual(position);
        await field.clear();
        expect(await voice.boundingBox()).toEqual(position);
      }
      await field.fill(
        'What is the plan for this weekend? Please include both Saturday and Sunday.',
      );
      expect((await bounds(field)).height).toBeGreaterThan(52);
      await field.clear();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(field).toHaveAttribute('placeholder', `Message ${name}`);
    } finally {
      if (name !== bot.name) await page.unrouteAll({ behavior: 'wait' });
    }
  });
}
