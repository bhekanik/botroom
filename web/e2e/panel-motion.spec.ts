import { expect, test, type Page } from '@playwright/test';
import { expectTabHighlight } from './tab-highlight';
import { openConversation } from './open-conversation';

test(
  'one selection follows the active panel tab and stops travelling with Reduce Motion',
  { tag: '@phone' },
  async ({ page }) => {
    const phone = page.viewportSize()!.width < 640;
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
  'Back closes the panel in one step and Forward returns to the last tab',
  { tag: '@phone' },
  async ({ page }) => {
    const { field } = await openConversation(page);
    await field.fill('Keep this draft');
    const info = page.getByRole('button', { name: 'Show bot panel', exact: true });
    await info.click();
    const tabs = page.getByRole('tablist', { name: 'Bot panel' });
    const memory = tabs.getByRole('tab', { name: 'Memory' });
    await memory.click();
    await expect(memory).toHaveAttribute('aria-selected', 'true');
    await page.goBack();
    await expect(tabs).toHaveCount(0);
    await expect(field).toHaveValue('Keep this draft');
    await page.goForward();
    await expect(memory).toHaveAttribute('aria-selected', 'true');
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
    if (page.viewportSize()!.width >= 640) {
      await expect(page.getByRole('tab', { name: 'Details', exact: true })).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(close).toHaveCount(0);
    await expect(title).toBeFocused();
    await expect(field).toHaveValue('Keep this draft');
  },
);

test('the Close hint waits for pointer movement and lets Escape close Details', async ({
  page,
}) => {
  await page.clock.install();
  await openConversation(page);
  const info = page.getByRole('button', { name: 'Show bot panel', exact: true });
  await info.click();
  const close = page.getByRole('button', { name: 'Close panel', exact: true });
  await expect(close).toBeVisible();
  await expect(page.locator('[data-panel-moving]')).toHaveCount(0);
  const hint = page.getByRole('tooltip', { name: /^Close panel/ });
  await close.dispatchEvent('pointerenter', { pointerType: 'mouse' });
  await page.clock.fastForward(500);
  await expect(hint).not.toBeVisible();
  await page.mouse.move(460, 520);
  await close.hover();
  await expect(hint).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(close).toHaveCount(0);
  await expect(info).toBeFocused();
});

async function interruptOpening(page: Page, reducedMotion: 'no-preference' | 'reduce') {
  await page.setViewportSize({ width: 800, height: 780 });
  await page.emulateMedia({ reducedMotion });
  const { field } = await openConversation(page);
  await field.fill('Keep this draft');
  const info = page.getByRole('button', { name: 'Show bot panel', exact: true });
  await info.hover();
  await expect(page.getByRole('tooltip')).toBeVisible();
  const start = await info.evaluate((button) => {
    const observer = new MutationObserver(() => {
      const dock = document.querySelector('[data-panel-moving] [data-bot-panel]')?.parentElement;
      const slide = dock?.getAnimations()[0];
      if (!slide) return;
      observer.disconnect();
      slide.pause();
      slide.currentTime = Number(slide.effect!.getTiming().duration) / 2;
    });
    observer.observe(document.body, { attributeFilter: ['data-panel-moving'] });
    return window.innerWidth - button.getBoundingClientRect().right;
  });
  await info.click();
  const details = page.locator('[data-bot-panel]');
  await expect(details).toBeVisible();
  await expect(details.getByRole('button', { name: 'Close panel' })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Activity & logs' })).toBeVisible();
  await expect(page.locator('[data-rail]')).toBeVisible();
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
  if (reducedMotion === 'reduce') expect(current.inset).toBeCloseTo(current.width, 0);
  else expect(current.inset).toBeLessThan(current.width);
  expect(current.gap).toBeCloseTo(start, 0);
  await expect(page.getByRole('tooltip')).not.toBeVisible();
  await page.keyboard.press('Escape');
  await expect(details).toHaveCount(0);
  await expect(info).toBeFocused();
  await expect(field).toHaveValue('Keep this draft');
  await expect(page.locator('[data-panel-moving]')).toHaveCount(0);
  await expect(page.locator('[data-rail]')).toHaveCount(0);
}

test('Escape halfway through opening Details keeps controls beside it', async ({ page }) => {
  await interruptOpening(page, 'no-preference');
});

test('Reduce Motion keeps Details still and Escape restores the sidebar', async ({ page }) => {
  await interruptOpening(page, 'reduce');
});

test('each part of a narrow window changes layout only when it stops fitting', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 900 });
  await openConversation(page);
  const main = page.locator('#main');
  const row = page.locator('[data-bot-row]').first();
  const width = async () => (await main.boundingBox())!.width;
  await expect(row).toBeVisible();
  expect(await width()).toBeGreaterThanOrEqual(360);

  await page.getByRole('button', { name: 'Show bot panel', exact: true }).click();
  const sheet = page.getByRole('dialog').filter({ has: page.getByRole('tablist') });
  const docked = page.getByRole('complementary', { name: 'InvestBot details' });
  await expect(sheet).toBeVisible();
  await page.setViewportSize({ width: 743, height: 900 });
  await expect(sheet).toBeVisible();
  await page.setViewportSize({ width: 744, height: 900 });
  await expect(docked).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect.poll(width).toBeGreaterThanOrEqual(360);

  await page.getByRole('button', { name: 'Close panel', exact: true }).click();
  await page.setViewportSize({ width: 639, height: 900 });
  await expect(row).toBeHidden();
  expect(await width()).toBe(639);

  const chat = new URL(page.url());
  chat.searchParams.set('settings', 'models');
  await page.setViewportSize({ width: 767, height: 900 });
  await page.goto(chat.href);
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const menu = settings.getByRole('navigation', { name: 'Settings sections' });
  await expect(settings.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(menu).toHaveCount(0);
  await page.setViewportSize({ width: 768, height: 900 });
  await expect(menu).toBeVisible();
});

for (const [name, shown] of [
  ['Sam Rivera', true],
  ['Alexandria Featherstone', false],
] as const) {
  test(`the account row ${shown ? 'shows' : 'leaves out'} the name ${name}`, async ({ page }) => {
    await page.route('**/api/access', (route) =>
      route.fulfill({ json: { user: { name, email: 'person@example.com' } } }),
    );
    await openConversation(page);
    const account = page.getByRole('button', { name: `Account and more: ${name}` });
    await expect(account).toBeVisible();
    const inside = await account.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const text = button.lastElementChild!.getBoundingClientRect();
      return text.top < box.bottom && text.right <= box.right;
    });
    expect(inside).toBe(shown);
  });
}
