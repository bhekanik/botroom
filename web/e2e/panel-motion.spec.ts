import { expect, test } from '@playwright/test';
import { expectTabHighlight } from './tab-highlight';
import { openConversation } from './open-conversation';

test(
  'one selection follows the active panel tab and stops travelling with Reduce Motion',
  { tag: '@phone' },
  async ({ page }) => {
    const phone = page.viewportSize()!.width < 768;
    if (phone) await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await openConversation(page);
    await page.getByRole('button', { name: 'Show bot panel', exact: true }).click();
    const tabs = page.getByRole('tablist', { name: 'Bot panel' });
    const mark = tabs.locator('[data-slot="tabs-indicator"]');
    await expect(mark).toBeVisible();
    if (phone) {
      const minimum = await tabs
        .getByRole('tab')
        .evaluateAll((buttons) =>
          Math.min(...buttons.map((button) => Math.min(button.clientHeight, button.clientWidth))),
        );
      expect(minimum).toBeGreaterThanOrEqual(44);
    }
    await mark.evaluate((node) => {
      node.addEventListener('transitionrun', (event) => {
        if (event instanceof TransitionEvent && event.propertyName === 'translate') {
          node.setAttribute('data-trips', String(Number(node.getAttribute('data-trips')) + 1));
        }
      });
    });
    for (const name of ['Trust', 'Details']) {
      if (name === 'Details') await page.emulateMedia({ reducedMotion: 'reduce' });
      const tab = tabs.getByRole('tab', { name });
      await tab.click();
      await expectTabHighlight(tabs, name);
      await expect(mark).toHaveAttribute('data-trips', '1');
    }
  },
);

test(
  'closing Details while it loads keeps it closed when the download finishes',
  { tag: '@phone' },
  async ({ page }) => {
    const pages = /\/PanelPages-[\w-]+\.js/;
    const gate = Promise.withResolvers<void>();
    await page.route(pages, (route) => gate.promise.then(() => route.continue()));
    const info = page.getByRole('button', { name: 'Show bot panel', exact: true });
    const close = page.getByRole('button', { name: 'Close panel', exact: true });
    try {
      await openConversation(page);
      await info.click();
      await expect(page.getByRole('status').filter({ hasText: 'Loading Details…' })).toBeVisible();
      await expect(close).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(close).toHaveCount(0);
      const [download] = await Promise.all([page.waitForResponse(pages), gate.resolve()]);
      await download.finished();
      await expect(info).toBeFocused();
      await expect(close).toHaveCount(0);
      await info.press('Enter');
      await expect(page.getByRole('button', { name: 'Activity & logs' })).toBeVisible();
    } finally {
      gate.resolve();
    }
  },
);

test(
  'closing conversation details returns to the trigger that opened them',
  { tag: '@phone' },
  async ({ page }) => {
    const { field } = await openConversation(page);
    await field.fill('Keep this draft');
    const info = page.getByRole('button', { name: 'Show bot panel', exact: true });
    const title = page.getByRole('button', { name: 'InvestBot details', exact: true });
    const close = page.getByRole('button', { name: 'Close panel', exact: true });
    await info.click();
    await close.click();
    await expect(close).toHaveCount(0);
    await expect(info).toBeFocused();
    await title.press('Enter');
    await expect(close).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(close).toHaveCount(0);
    await expect(title).toBeFocused();
    await expect(field).toHaveValue('Keep this draft');
  },
);

test('Escape closes Details with a hint over the Close button', async ({ page }) => {
  await openConversation(page);
  const info = page.getByRole('button', { name: 'Show bot panel', exact: true });
  await info.click();
  const close = page.getByRole('button', { name: 'Close panel', exact: true });
  await expect(close).toBeVisible();
  await expect(page.locator('[data-panel-moving]')).toHaveCount(0);
  await page.mouse.move(460, 520);
  await close.hover();
  await expect(page.getByRole('tooltip', { name: /^Close panel/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(close).toHaveCount(0);
  await expect(info).toBeFocused();
});

test('Escape halfway through opening Details keeps controls beside it', async ({ page }) => {
  await page.setViewportSize({ width: 920, height: 780 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const { field } = await openConversation(page);
  await field.fill('Keep this draft');
  const info = page.getByRole('button', { name: 'Show bot panel', exact: true });
  await info.hover();
  await expect(page.getByRole('tooltip')).toBeVisible();
  const start = await info.evaluate((button) => {
    const observer = new MutationObserver(() => {
      const dock = document.querySelector('[data-panel-moving]');
      const slide = dock?.getAnimations()[0];
      if (!slide) return;
      observer.disconnect();
      slide.pause();
      slide.currentTime = Number(slide.effect!.getTiming().duration) / 2;
    });
    observer.observe(document.body, { subtree: true, attributeFilter: ['data-panel-moving'] });
    return window.innerWidth - button.getBoundingClientRect().right;
  });
  await info.click();
  const details = page.locator('[data-bot-panel]');
  await expect(details).toBeVisible();
  const hide = page.getByRole('button', { name: 'Hide bot panel', exact: true });
  const current = await hide.evaluate((button) => {
    const panel = document.querySelector('[data-bot-panel]')!.getBoundingClientRect();
    return {
      inset: window.innerWidth - panel.left,
      width: panel.width,
      gap: panel.left - button.getBoundingClientRect().right,
    };
  });
  expect(current.inset).toBeGreaterThan(0);
  expect(current.inset).toBeLessThan(current.width);
  expect(current.gap).toBeCloseTo(start, 0);
  await expect(page.getByRole('tooltip')).not.toBeVisible();
  await page.keyboard.press('Escape');
  await expect(details).toHaveCount(0);
  await expect(info).toBeFocused();
  await expect(field).toHaveValue('Keep this draft');
  await expect(page.locator('[data-panel-moving]')).toHaveCount(0);
});
