import { expect, test, type Page } from '@playwright/test';
import { openConversation } from './open-conversation';

test(
  'Escape closes just the message menu and returns to More',
  { tag: '@phone' },
  async ({ page }) => {
    const { message, field } = await openConversation(page);
    await field.fill('Keep this draft');
    const more = message.getByRole('button', { name: 'More actions' });
    await more.press('Enter');
    const menu = page.getByRole('menu').or(page.getByRole('dialog', { name: 'Reply actions' }));
    await expect(menu).toBeVisible();
    if (page.viewportSize()!.width < 768) {
      const close = await menu.getByRole('button', { name: 'Close', exact: true }).boundingBox();
      expect(Math.min(close!.width, close!.height)).toBeGreaterThanOrEqual(44);
    }
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(more).toBeFocused();
    await expect(field).toHaveValue('Keep this draft');
    await page.keyboard.press('Escape');
    await expect(field).toBeFocused();
  },
);

test(
  'cancelling a reply keeps the draft and the same action position',
  { tag: '@phone' },
  async ({ page }) => {
    const { message, field } = await openConversation(page);
    const voice = page.getByRole('button', { name: 'Start voice mode' });
    const send = page.getByRole('button', { name: 'Send', exact: true });
    const place = await voice.boundingBox();
    await field.fill('Which one?');
    await expect(send).toBeEnabled();
    expect(await send.boundingBox()).toEqual(place);
    await message.getByRole('button', { name: 'Reply', exact: true }).click();
    await expect(field).toBeFocused();
    await page.getByRole('button', { name: 'Cancel reply' }).click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Which one?');
    await expect(page.getByText('Replying to InvestBot')).toHaveCount(0);
    await field.clear();
    await expect(voice).toBeVisible();
    expect(await voice.boundingBox()).toEqual(place);
  },
);

test(
  'a short phone keeps the field in place as a photo and reply close',
  { tag: '@phone' },
  async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const { message, field } = await openConversation(page);
    await field.fill('Keep this');
    expect(
      await field.evaluate(
        (input) => input.closest('form')!.scrollWidth - input.closest('form')!.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    const send = page.getByRole('button', { name: 'Send', exact: true });
    const origin = await field.boundingBox();
    const action = await send.boundingBox();
    await message.getByRole('button', { name: 'Reply', exact: true }).click();
    const cancel = page.getByRole('button', { name: 'Cancel reply' });
    await expect(cancel).toBeVisible();
    expect(await field.boundingBox()).toEqual(origin);
    await field.evaluate(async (textarea) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 4;
      const data = new DataTransfer();
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!)));
      data.items.add(new File([blob], 'notes.png', { type: 'image/png' }));
      textarea.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }));
    });
    const remove = page.getByRole('button', { name: 'Remove and delete notes.png' });
    await expect(remove).toBeVisible();
    expect(await send.boundingBox()).toEqual(action);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/attachments/*/delete', async (route) => {
      await held;
      await route.continue();
    });
    try {
      await remove.click();
      await expect(remove).toBeDisabled();
      await expect(send).toBeDisabled();
      await expect(field).toBeFocused();
    } finally {
      release();
    }
    await expect(remove).toHaveCount(0);
    await expect(send).toBeEnabled();
    await cancel.click();
    expect(await field.boundingBox()).toEqual(origin);
    await expect(page.locator('[data-composer-expansion]')).toHaveCount(0);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Keep this');
    expect(await send.boundingBox()).toEqual(action);
  },
);

test(
  'a reaction stays on its message until a refusal restores the previous choice',
  { tag: '@phone' },
  async ({ page }) => {
    const { message, field } = await openConversation(page);
    const react = message.getByRole('button', { name: 'React', exact: true });
    const mine = message.getByRole('button', { name: /Remove reaction/ });
    const before = await field.boundingBox();
    let refuse!: () => void;
    const held = new Promise<void>((resolve) => {
      refuse = resolve;
    });
    await page.route('**/reactions', async (route) => {
      await held;
      await route.fulfill({
        status: 409,
        json: { error: { code: 'conflict', message: 'The reaction changed.' } },
      });
    });
    await react.click();
    const choice = page.getByRole('button', { name: 'Heart', exact: true });
    try {
      await choice.click();
      await expect(choice).toHaveCount(0);
      await expect(mine).toBeVisible();
      await expect(mine).toBeDisabled();
      expect(await field.boundingBox()).toEqual(before);
    } finally {
      refuse();
    }
    await expect(react).toBeEnabled();
    await expect(mine).toHaveCount(0);
    await expect(react).toBeFocused();
  },
);

test(
  'the reply action in the phone sheet hands focus to the draft',
  { tag: '@phone' },
  async ({ page }, info) => {
    test.skip(!info.project.use.isMobile);
    const { message, field } = await openConversation(page);
    await field.fill('Keep writing');
    await message.getByRole('button', { name: 'More actions' }).click();
    const sheet = page.getByRole('dialog', { name: 'Reply actions' });
    await sheet.getByRole('button', { name: 'Reply', exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Cancel reply' })).toBeVisible();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Keep writing');
  },
);

test('React keeps keyboard focus while reactions load and accepts Enter when ready', async ({
  page,
}) => {
  const { message } = await openConversation(page);
  const react = message.getByRole('button', { name: 'React', exact: true });
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/message-interactions/read', async (route) => {
    await held;
    await route.continue();
  });
  const choice = page.getByRole('button', { name: 'Heart', exact: true });
  try {
    await page.reload();
    await expect(react).toBeDisabled();
    await expect(react).toHaveAttribute('aria-busy', 'true');
    await react.focus();
    await expect(react).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(choice).toHaveCount(0);
  } finally {
    release();
  }
  await expect(react).toBeEnabled();
  await expect(react).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(choice).toBeVisible();
});

test('a lost reaction receipt can be retried once or discarded without sending twice', async ({
  page,
}) => {
  const { message } = await openConversation(page);
  const react = message.getByRole('button', { name: 'React', exact: true });
  const mine = message.getByRole('button', { name: /Remove reaction/ });
  const notice = page
    .getByRole('status')
    .filter({ hasText: 'Your last reaction is not confirmed.' });
  const requests: unknown[] = [];
  await page.route('**/reactions', async (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 2) return route.continue();
    return route.abort('failed');
  });
  await react.click();
  await page.getByRole('button', { name: 'Heart', exact: true }).click();
  await expect(notice).toBeVisible();
  await expect(mine).toHaveCount(0);
  await page.reload();
  await expect(notice).toBeVisible();
  await expect(react).toBeEnabled();
  expect(requests).toHaveLength(1);
  await notice.getByRole('button', { name: 'Try again' }).click();
  await expect(mine).toBeEnabled();
  await expect(notice).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  await mine.click();
  await expect(notice).toBeVisible();
  await expect(mine).toBeEnabled();
  await notice.getByRole('button', { name: 'Cancel' }).click();
  await page.reload();
  await expect(mine).toBeEnabled();
  await expect(notice).toHaveCount(0);
  expect(requests).toHaveLength(3);
  await page.unroute('**/reactions');
  await mine.click();
  await expect(react).toBeEnabled();
  await expect(mine).toHaveCount(0);
});

async function openGeneral(page: Page) {
  await page.goto('/');
  const narrow = page.viewportSize()!.width < 768;
  const account = page
    .getByRole('button', { name: narrow ? /Account and more| menu$/i : /Account and more/ })
    .first();
  await account.click();
  await page.getByRole('menuitem', { name: /^Settings/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const general = dialog.getByRole('button', { name: /^General/ }).first();
  if (narrow) await general.click();
  return { narrow, account, dialog, general };
}

test(
  'touch feedback is opt-in and a refused action never buzzes again',
  { tag: '@phone' },
  async ({ page }, info) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } });
      Object.defineProperty(navigator, 'vibrate', {
        value: (ms: number) => {
          if (!sessionStorage.getItem('allowed')) return false;
          sessionStorage.setItem('taps', (sessionStorage.getItem('taps') ?? '') + ms + ',');
          return true;
        },
      });
    });
    const taps = () => page.evaluate(() => sessionStorage.getItem('taps'));
    const { dialog } = await openGeneral(page);
    await expect(dialog.getByRole('combobox', { name: 'Reduce motion' })).toBeVisible();
    const toggle = dialog.getByRole('switch', { name: 'Haptics' });
    if (!info.project.use.isMobile) return expect(toggle).toHaveCount(0);
    await expect(toggle).not.toBeChecked();
    await toggle.tap();
    await expect(page.getByText('This browser couldn’t start the vibration.')).toBeVisible();
    await expect(toggle).not.toBeChecked();
    await page.evaluate(() => sessionStorage.setItem('allowed', 'yes'));
    await toggle.tap();
    await expect(toggle).toBeChecked();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { message, field } = await openConversation(page);
    expect(await taps()).toEqual('8,');
    const copy = message.getByRole('button', { name: /Copy message/ });
    await copy.tap();
    await expect.poll(taps).toEqual('8,10,');
    const error = 'This action could not be saved.';
    await page.route(/\/(messages|reactions)$/, (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      return route.fulfill({
        status: 400,
        json: { error: { code: 'invalid_input', message: error } },
      });
    });
    const react = message.getByRole('button', { name: 'React', exact: true });
    await react.tap();
    await page.getByRole('button', { name: 'Heart', exact: true }).tap();
    await expect(react).toBeEnabled();
    await field.fill('Please keep this draft');
    await page.getByRole('button', { name: 'Send', exact: true }).tap();
    await expect(field).toHaveValue('Please keep this draft');
    expect(await taps()).toEqual('8,10,8,14,');
    await openGeneral(page);
    await expect(toggle).toBeChecked();
    await toggle.tap();
    await expect(toggle).not.toBeChecked();
    await openConversation(page);
    await copy.tap();
    expect(await taps()).toEqual('8,10,8,14,');
  },
);

test(
  'Back in settings restores the row and scroll position that opened the page',
  { tag: '@phone' },
  async ({ page }) => {
    const { narrow, account, dialog, general } = await openGeneral(page);
    const services = dialog.getByRole('button', { name: /^Services & technology/ });
    await services.focus();
    await expect(services).toBeInViewport();
    const position = () => services.evaluate((row) => row.closest('.overflow-y-auto')!.scrollTop);
    const before = await position();
    expect(before).toBeGreaterThan(0);
    await page.keyboard.press('Enter');
    await dialog.getByRole('button', { name: 'Back to General' }).click();
    await expect(services).toBeFocused();
    expect(await position()).toBe(before);
    if (narrow) {
      await dialog.getByRole('button', { name: 'All settings' }).click();
      await expect(general).toBeFocused();
    }
    await dialog.getByRole('button', { name: 'Close settings' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(account).toBeFocused();
  },
);

test(
  'Search keeps the query and keyboard position until it returns to its button',
  { tag: '@phone' },
  async ({ page }) => {
    await page.goto('/');
    const button = page.getByRole('button', { name: 'Search bots and actions' }).first();
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Search Botroom' });
    const field = dialog.getByRole('combobox');
    await expect(field).toBeFocused();
    if (page.viewportSize()!.width < 768) {
      await page.evaluate(() => {
        const view = window.visualViewport!;
        Object.defineProperty(view, 'height', { value: 303, configurable: true });
        view.dispatchEvent(new Event('resize'));
      });
      await expect.poll(() => dialog.evaluate((node) => node.offsetTop)).toBe(8);
    }
    await field.fill('Invest');
    await expect(dialog.getByRole('option', { name: /^InvestBot/ }).first()).toBeVisible();
    const changes = await field.evaluateHandle((entry: HTMLInputElement) => {
      const panel = entry.closest<HTMLElement>('[role="dialog"]')!;
      const top = panel.offsetTop;
      const moved: string[] = [];
      function observe() {
        if (!panel.isConnected || !panel.offsetHeight) return;
        if (entry.value !== 'Invest' || panel.offsetTop !== top) {
          moved.push(entry.value + ' at ' + panel.offsetTop);
          return;
        }
        requestAnimationFrame(observe);
      }
      observe();
      return moved;
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-palette]')).toHaveCount(0);
    await expect(button).toBeFocused();
    expect(await changes.jsonValue()).toEqual([]);
    await button.click();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
  },
);

test('the sidebar keeps the selected bot and keyboard focus in both layouts', async ({ page }) => {
  await openConversation(page);
  const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
  const expand = page.getByRole('button', { name: 'Expand sidebar' });
  const selected = page.locator('[data-bot-row][aria-current="page"]');
  const id = await selected.getAttribute('data-bot-row');
  expect(id).toBeTruthy();
  await collapse.press('Enter');
  await expect(expand).toBeFocused();
  await expect(selected).toHaveAttribute('data-bot-row', id!);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expand.press('Enter');
  await expect(collapse).toBeFocused();
  await expect(selected).toHaveAttribute('data-bot-row', id!);
});
