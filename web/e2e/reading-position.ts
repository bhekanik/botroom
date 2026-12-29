import { expect, type Locator, type Page } from '@playwright/test';

export const tallMessage = Array.from(
  { length: 28 },
  (_, i) =>
    `Stop ${i + 1}. After the bridge, cross the orchard. Take the trail past the trees and down to the lake.`,
).join('\n\n');

export async function expectLineHeld(page: Page, list: Locator, open: Locator, close: Locator) {
  await list.hover();
  const line = await list.evaluateHandle((view) => {
    const node = view.querySelector('[data-sent-message] [data-message-body]')?.firstChild;
    if (!(node instanceof Text)) throw new Error('Missing message text');
    const start = node.data.indexOf('Stop 14.');
    const range = new Range();
    range.setStart(node, start);
    range.setEnd(node, start + 8);
    return range;
  });
  const target = await page
    .locator('main header')
    .first()
    .evaluate((header) => Math.round(header.getBoundingClientRect().bottom) + 8);
  await page.mouse.wheel(
    0,
    (await line.evaluate((mark) => Math.round(mark.getBoundingClientRect().top))) - target,
  );
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible();
  const position = () =>
    line.evaluate(async (mark) => {
      const offsets = [];
      for (let i = 0; i < 10; i++) {
        await new Promise(requestAnimationFrame);
        offsets.push(Math.round(mark.getBoundingClientRect().top));
      }
      return [...new Set(offsets)];
    });
  await expect.poll(position).toEqual([target]);
  await open.click();
  await expect(close).toBeVisible();
  await expect(page.locator('[data-panel-moving]')).toHaveCount(0);
  await expect.poll(position).toEqual([target]);
  await close.click();
  await expect(close).toHaveCount(0);
  await expect.poll(position).toEqual([target]);
}
